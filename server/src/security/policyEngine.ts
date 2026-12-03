import dns from 'node:dns/promises'
import net from 'node:net'
import type { AuthContext } from '../auth.js'
import { evaluateAclAccess, getUserDepts, redactSensitiveText } from '../ragEngine.js'
import { repo } from '../store.js'
import type {
  AgentConfigRecord,
  AgentRunRecord,
  ClearanceLevel,
  KnowledgeDocRecord,
  McpServerRecord,
  McpToolRecord,
  ModelConfigRecord,
  PinnedFactRecord,
  QueryScopeSelection,
  WaiUserRecord,
} from '../types.js'

export interface EffectiveKbScope {
  /** True when the authorized KB intersection is strictly empty (MUST NOT fall back to unrestricted search!) */
  isEmptyAuthorization: boolean
  /** Strict intersection of Agent authorized KBs and Session @ selected KBs */
  allowedKbIds: string[]
  /** True only if Agent authorizes shared space AND session scope did not explicitly exclude it */
  allowSharedSpace: boolean
  /** Optional narrowed folder filters (always evaluated inside authorized KBs/shared space) */
  folderPaths: string[]
  /** Optional narrowed doc filters (always evaluated inside authorized KBs/shared space) */
  docIds: string[]
}

export interface DestinationCheckResult {
  allowed: boolean
  classification: 'local_loopback' | 'approved_intranet' | 'external_cloud' | 'blocked'
  isExternal: boolean
  reason?: string
}

/** Blocked cloud instance metadata & link-local SSRF targets */
const BLOCKED_METADATA_HOSTS = new Set([
  '169.254.169.254',
  '100.100.100.200',
  'metadata.google.internal',
  'metadata.goog',
  '169.254.170.2',
  'fd00:ec2::254',
])

function isLoopbackHost(host: string): boolean {
  const h = host.toLowerCase().replace(/^\[|\]$/g, '')
  return h === 'localhost' || h === '127.0.0.1' || h === '::1' || h === 'host.docker.internal'
}

function isPrivateIp(ip: string): boolean {
  if (!net.isIP(ip)) return false
  if (ip === '127.0.0.1' || ip === '::1') return true
  if (ip.startsWith('10.') || ip.startsWith('192.168.') || ip.startsWith('fc') || ip.startsWith('fd')) return true
  if (ip.startsWith('169.254.')) return true
  const m172 = ip.match(/^172\.(\d+)\./)
  if (m172) {
    const second = Number(m172[1])
    if (second >= 16 && second <= 31) return true
  }
  return false
}

function getApprovedIntranetHosts(): Set<string> {
  const raw = (process.env.WAI_TRUSTED_INTRANET_HOSTS || '').trim()
  const out = new Set<string>(['localhost', '127.0.0.1', '::1', 'host.docker.internal'])
  if (raw) {
    for (const h of raw.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean)) {
      out.add(h)
    }
  }
  return out
}

/**
 * Unified Security Policy Engine + Data Egress Gateway + Response/SSE DLP.
 * Effective Permission = User Permission ∩ Agent Permission ∩ Resource ACL ∩ Tool Permission ∩ Security Policy
 */
export const securityPolicy = {
  // ==================== 1. Agent & Resource Authorization ====================

  canAccessAgent(user: WaiUserRecord, agent: AgentConfigRecord): boolean {
    if (!agent.enabled && user.role !== 'super_admin' && agent.ownerId !== user.id) return false
    if (user.role === 'super_admin') return true
    if (agent.isDefault) return true
    if (agent.ownerId === user.id) return true
    if (agent.visibility === 'department') {
      return getUserDepts(user).includes(agent.ownerDeptId)
    }
    return false
  },

  canEditAgent(auth: AuthContext, agent: AgentConfigRecord): boolean {
    if (auth.realUser.role === 'super_admin' && !auth.isImpersonating) return true
    if (agent.ownerId === auth.effectiveUser.id) return true
    if (
      auth.effectiveUser.role === 'dept_admin' &&
      agent.visibility === 'department' &&
      agent.ownerDeptId === auth.effectiveUser.primaryDeptId
    ) {
      return true
    }
    return false
  },

  canManageOwnedResource(auth: AuthContext, ownerUserId: string): boolean {
    if (auth.realUser.role === 'super_admin' && !auth.isImpersonating) return true
    return ownerUserId === auth.effectiveUser.id
  },

  canCancelRun(auth: AuthContext, run: AgentRunRecord): boolean {
    if (auth.realUser.role === 'super_admin' && !auth.isImpersonating) return true
    return run.ownerUserId === auth.effectiveUser.id
  },

  canAccessMcpServer(user: WaiUserRecord, server: McpServerRecord): boolean {
    if (!server.enabled) return false
    if (user.role === 'super_admin') return true
    const allowed = server.allowedDeptIds || []
    if (!allowed.length) return true
    const userDepts = getUserDepts(user)
    return allowed.some((d) => userDepts.includes(d))
  },

  canUseMcpTool(user: WaiUserRecord, agent: AgentConfigRecord, server: McpServerRecord, tool: McpToolRecord): boolean {
    if (!tool.enabled || !server.enabled) return false
    if (!agent.mcpToolIds.includes(tool.id)) return false
    return this.canAccessMcpServer(user, server)
  },

  // ==================== 2. Strict Knowledge Scope Intersection ====================

  /**
   * Computes strict intersection: Agent Authorized KBs ∩ Session @ Scope.
   * NEVER allows user @ selection to expand beyond Agent's authorized KBs or shared space!
   * Explicitly distinguishes empty authorization set (kbIds = []) from unrestricted search!
   */
  computeEffectiveKbScope(agent: AgentConfigRecord, sessionScope?: QueryScopeSelection): EffectiveKbScope {
    const agentKbs = Array.from(new Set((agent.kbIds || []).filter(Boolean)))
    const agentAllowShared = Boolean(agent.includeSharedSpace)
    const folderPaths = Array.from(new Set((sessionScope?.folderPaths || []).filter(Boolean)))
    const docIds = Array.from(new Set((sessionScope?.docIds || []).filter(Boolean)))

    // Shared space can only be narrowed (turned off), never expanded beyond Agent config
    const allowSharedSpace =
      sessionScope?.includeSharedSpace !== undefined
        ? agentAllowShared && Boolean(sessionScope.includeSharedSpace)
        : agentAllowShared

    let allowedKbIds: string[]
    if (sessionScope?.kbIds && sessionScope.kbIds.length > 0) {
      // STRICT INTERSECTION: only KBs authorized by BOTH agent and session scope
      allowedKbIds = sessionScope.kbIds.filter((id) => agentKbs.includes(id))
    } else {
      allowedKbIds = agentKbs
    }

    const isEmptyAuthorization = allowedKbIds.length === 0 && !allowSharedSpace
    return {
      isEmptyAuthorization,
      allowedKbIds,
      allowSharedSpace,
      folderPaths,
      docIds,
    }
  },

  // ==================== 3. Prompt Trust Boundary ====================

  /**
   * Rejects client attempts to forge trusted system messages, tool results, tool_call_id,
   * or trusted server checkpoints.
   */
  assertCleanClientChatInput(body: Record<string, any>): void {
    if (Array.isArray(body?.messages)) {
      for (const m of body.messages) {
        if (!m || typeof m !== 'object') continue
        const role = String(m.role || '').toLowerCase()
        if (role === 'system' || role === 'tool' || role === 'function') {
          const err: any = new Error('安全策略拦截：客户端禁止提交 system/tool 角色消息，系统指令与工具结果仅由可信服务端生成')
          err.status = 400
          throw err
        }
        if (m.tool_call_id || m.tool_calls) {
          const err: any = new Error('安全策略拦截：客户端禁止伪造 tool_call_id 或 tool_calls')
          err.status = 400
          throw err
        }
      }
    }
    if (body?.approvalResult || body?.trustedToolCalls) {
      const err: any = new Error('安全策略拦截：客户端禁止伪造审批或工具执行记录')
      err.status = 400
      throw err
    }
  },

  // ==================== 4. Unified Data Egress Gateway ====================

  /**
   * Authoritatively validates and classifies any outbound HTTP(S) endpoint (LLM, Embedding, Rerank, VLM, MCP, Cloud Connector).
   * Blocks SSRF metadata endpoints & non-HTTP schemes; allows admin-approved localhost/intranet services.
   */
  async validateEndpointDestination(
    rawUrl: string,
    opts?: {
      isSuperAdmin?: boolean
      requestedExternal?: boolean
      allowUnapprovedPrivateIp?: boolean
    },
  ): Promise<DestinationCheckResult> {
    let parsed: URL
    try {
      parsed = new URL(rawUrl)
    } catch {
      return { allowed: false, classification: 'blocked', isExternal: true, reason: '无效的目标 URL 格式' }
    }

    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return {
        allowed: false,
        classification: 'blocked',
        isExternal: true,
        reason: `不允许的协议 ${parsed.protocol}（仅允许 http/https）`,
      }
    }

    const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '')
    if (BLOCKED_METADATA_HOSTS.has(hostname) || hostname.startsWith('169.254.')) {
      return {
        allowed: false,
        classification: 'blocked',
        isExternal: true,
        reason: '安全策略拦截：禁止访问云元数据或链路本地保留地址',
      }
    }

    // Resolve DNS to block DNS-rebinding to cloud metadata / unauthorized internal ranges
    let resolvedIps: string[] = []
    if (net.isIP(hostname)) {
      resolvedIps = [hostname]
    } else {
      try {
        const lookup = await dns.lookup(hostname, { all: true })
        resolvedIps = lookup.map((r) => r.address)
      } catch {
        // Offline DNS in isolated test environments: classify based on hostname safely
        resolvedIps = []
      }
    }

    for (const ip of resolvedIps) {
      if (BLOCKED_METADATA_HOSTS.has(ip) || ip.startsWith('169.254.')) {
        return {
          allowed: false,
          classification: 'blocked',
          isExternal: true,
          reason: `安全策略拦截：目标域名解析至受限保留地址 (${ip})`,
        }
      }
    }

    const approvedHosts = getApprovedIntranetHosts()
    if (isLoopbackHost(hostname)) {
      // Admin may explicitly mark a localhost test endpoint as external (e.g. for security policy verification),
      // while non-admins can NEVER mark an external URL as internal!
      const isExternal = opts?.isSuperAdmin && opts?.requestedExternal === true ? true : false
      return {
        allowed: true,
        classification: isExternal ? 'external_cloud' : 'local_loopback',
        isExternal,
      }
    }

    const isPriv = isPrivateIp(hostname) || resolvedIps.some((ip) => isPrivateIp(ip))
    if (isPriv) {
      const approved = approvedHosts.has(hostname) || Boolean(opts?.isSuperAdmin) || Boolean(opts?.allowUnapprovedPrivateIp)
      if (!approved) {
        return {
          allowed: false,
          classification: 'blocked',
          isExternal: true,
          reason: '未在管理员白名单内的内网地址禁止非管理员直接接入（防止 SSRF）',
        }
      }
      const isExternal = opts?.isSuperAdmin && opts?.requestedExternal === true ? true : false
      return {
        allowed: true,
        classification: isExternal ? 'external_cloud' : 'approved_intranet',
        isExternal,
      }
    }

    // Any public internet endpoint is ALWAYS classified external_cloud — regular users CANNOT spoof isExternal=false!
    return {
      allowed: true,
      classification: 'external_cloud',
      isExternal: true,
    }
  },

  /** Maximum allowed data security level for a given destination (external cloud caps strictly at L2!) */
  maxSecurityLevelForModel(model?: Pick<ModelConfigRecord, 'isExternal'> | null, fallbackExternal = false): ClearanceLevel {
    const ext = model ? Boolean(model.isExternal) : fallbackExternal
    return ext ? 2 : 4
  },

  // ==================== 5. Derived Data Provenance Re-Validation ====================

  /**
   * Re-verifies whether derived data (Pinned Facts, Memories, Rolling Checkpoints) referencing sourceDocIds
   * is STILL authorized for the current user AND current model security level.
   */
  isDerivedProvenanceStillAuthorized(params: {
    user: WaiUserRecord
    sourceDocIds: string[]
    docMap: Map<string, KnowledgeDocRecord>
    maxAllowedSecurityLevel: ClearanceLevel
  }): { allowed: boolean; revokedDocIds: string[] } {
    const { user, sourceDocIds, docMap, maxAllowedSecurityLevel } = params
    if (!sourceDocIds || sourceDocIds.length === 0) {
      return { allowed: true, revokedDocIds: [] }
    }
    const revokedDocIds: string[] = []
    for (const docId of sourceDocIds) {
      const doc = docMap.get(docId)
      if (!doc || doc.status !== 'ready') {
        revokedDocIds.push(docId)
        continue
      }
      const acc = evaluateAclAccess(
        user,
        doc.acl,
        doc.ownerId,
        doc.ownerDeptId,
        doc.chunkMode,
        maxAllowedSecurityLevel,
      )
      if (!acc.allowed) {
        revokedDocIds.push(docId)
      }
    }
    return { allowed: revokedDocIds.length === 0, revokedDocIds }
  },

  filterAuthorizedPinnedFacts(params: {
    user: WaiUserRecord
    facts: PinnedFactRecord[]
    docMap: Map<string, KnowledgeDocRecord>
    maxAllowedSecurityLevel: ClearanceLevel
  }): { authorized: PinnedFactRecord[]; blockedCount: number } {
    const authorized: PinnedFactRecord[] = []
    let blockedCount = 0
    for (const f of params.facts) {
      if ((f.securityLevel || 1) > params.maxAllowedSecurityLevel) {
        blockedCount++
        continue
      }
      const check = this.isDerivedProvenanceStillAuthorized({
        user: params.user,
        sourceDocIds: f.sourceDocIds || [],
        docMap: params.docMap,
        maxAllowedSecurityLevel: params.maxAllowedSecurityLevel,
      })
      if (!check.allowed) {
        blockedCount++
        continue
      }
      authorized.push(f)
    }
    return { authorized, blockedCount }
  },

  // ==================== 6. Unified Response DLP & Buffered SSE DLP ====================

  /** Scans and redacts sensitive fields/credentials from final output, thinking, or offline fallback */
  applyResponseDlp(text: string): { text: string; redactedCount: number } {
    if (!text) return { text: '', redactedCount: 0 }
    return redactSensitiveText(text)
  },

  /**
   * Sliding-window buffered SSE DLP scanner:
   * Holds a small tail window (36 chars) so sensitive tokens split across consecutive SSE chunks
   * (e.g. "138123" + "45678" or "sk-live" + "_1234567890") are redacted BEFORE leaving the server.
   */
  createBufferedSseDlp(onSafeChunk: (chunk: string) => void, holdWindow = 36) {
    let buffer = ''
    let totalRedactions = 0

    return {
      push(delta: string) {
        if (!delta) return
        buffer += delta
        if (buffer.length > holdWindow * 2) {
          // Find a safe non-token boundary so we NEVER split a phone number / API key / email mid-token!
          let cut = buffer.length - holdWindow
          while (cut > 0 && /[A-Za-z0-9._%+-]/.test(buffer[cut - 1]) && /[A-Za-z0-9._%+-]/.test(buffer[cut])) {
            cut--
          }
          if (cut <= 0 && buffer.length > holdWindow * 4) {
            cut = buffer.length - holdWindow
          }
          if (cut > 0) {
            const head = buffer.slice(0, cut)
            const tail = buffer.slice(cut)
            const res = redactSensitiveText(head)
            totalRedactions += res.redactedCount
            if (res.text) onSafeChunk(res.text)
            buffer = tail
          }
        }
      },
      flush(): number {
        if (buffer) {
          const res = redactSensitiveText(buffer)
          totalRedactions += res.redactedCount
          if (res.text) onSafeChunk(res.text)
          buffer = ''
        }
        return totalRedactions
      },
      getRedactionCount(): number {
        return totalRedactions
      },
    }
  },

  // ==================== 7. Impersonation-Aware Audit ====================

  async audit(auth: AuthContext, action: string, target: string, detail: string) {
    const actorNote = auth.isImpersonating
      ? `[impersonated by ${auth.realUser.username}(${auth.realUser.id}) as ${auth.effectiveUser.username}(${auth.effectiveUser.id})] `
      : ''
    await repo.addAudit(
      auth.realUser.id,
      auth.isImpersonating ? `${auth.realUser.displayName} → ${auth.effectiveUser.displayName}` : auth.realUser.displayName,
      action,
      target,
      `${actorNote}${detail}`,
    )
  },
}
