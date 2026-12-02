<template>
  <div class="max-w-6xl mx-auto p-4 sm:p-6 space-y-5">
    <!-- Top Header + Dual Main Tab (部门知识库 | 共享空间) -->
    <div class="flex flex-wrap items-center justify-between gap-3">
      <div class="flex items-center gap-3">
        <div class="flex rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-1 text-xs">
          <button
            @click="mainTab = 'dept'"
            class="px-3.5 py-1.5 rounded-lg font-medium transition-colors flex items-center gap-1.5"
            :class="mainTab === 'dept' ? 'bg-indigo-600 text-white' : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'"
          >
            <FolderLock class="w-3.5 h-3.5" />
            <span>部门知识库 ({{ store.documents.length }})</span>
          </button>
          <button
            @click="mainTab = 'shared'"
            class="px-3.5 py-1.5 rounded-lg font-medium transition-colors flex items-center gap-1.5"
            :class="mainTab === 'shared' ? 'bg-indigo-600 text-white' : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'"
          >
            <Share2 class="w-3.5 h-3.5" />
            <span>共享空间 ({{ store.sharedSpace.sharedWithMe.length + store.sharedSpace.sharedByUs.length }})</span>
          </button>
        </div>
      </div>

      <div class="flex items-center gap-2">
        <button
          @click="openParserSettings"
          class="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs hover:border-indigo-500"
        >
          解析与云端连接
        </button>
        <button
          v-if="store.effectiveUser?.role !== 'viewer'"
          @click="openImportModal('local')"
          class="px-3.5 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-medium hover:bg-indigo-500 flex items-center gap-1.5"
        >
          <Plus class="w-3.5 h-3.5" />
          <span>添加知识 (可选 ACL Chunk)</span>
        </button>
      </div>
    </div>

    <!-- ==================== TAB 1: DEPARTMENT KNOWLEDGE BASE ==================== -->
    <template v-if="mainTab === 'dept'">
      <!-- KB Filter Cards -->
      <div class="grid sm:grid-cols-4 gap-3 text-xs">
        <button
          @click="selectedKbId = ''"
          class="text-left p-3.5 rounded-xl border bg-white dark:bg-slate-900 transition-all"
          :class="selectedKbId === '' ? 'border-indigo-500 ring-1 ring-indigo-500' : 'border-slate-200 dark:border-slate-800 hover:border-indigo-400'"
        >
          <div class="font-semibold text-sm">全部已授权文档</div>
          <div class="text-slate-500 mt-1">当前视角可见 {{ store.documents.length }} 篇</div>
        </button>
        <button
          v-for="kb in store.kbs"
          :key="kb.id"
          @click="selectedKbId = kb.id"
          class="text-left p-3.5 rounded-xl border bg-white dark:bg-slate-900 transition-all"
          :class="selectedKbId === kb.id ? 'border-indigo-500 ring-1 ring-indigo-500' : 'border-slate-200 dark:border-slate-800 hover:border-indigo-400'"
        >
          <div class="flex items-center justify-between gap-2">
            <span class="font-semibold text-sm truncate">{{ kb.name }}</span>
            <span class="px-1.5 py-0.5 rounded bg-indigo-50 dark:bg-indigo-950 text-indigo-600 dark:text-indigo-300 text-[11px]">
              {{ kb.type }}
            </span>
          </div>
          <div class="text-slate-500 mt-1 truncate">{{ kb.desc }}</div>
        </button>
      </div>

      <!-- Authorized Documents Table -->
      <div class="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div class="px-4 py-3 border-b border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div class="flex items-center gap-2">
            <span class="text-sm font-semibold">文档与切片 ACL 列表</span>
            <span class="text-slate-500">当前身份：{{ store.deptName(store.effectiveUser?.primaryDeptId || '') }} · L{{ store.effectiveUser?.clearanceLevel }}</span>
          </div>
          <span class="text-slate-400">仅展示您有权访问的文档（零存在性泄露）</span>
        </div>

        <div class="overflow-x-auto">
          <table class="w-full text-left border-collapse text-xs">
            <thead>
              <tr class="border-b border-slate-100 dark:border-slate-800 text-slate-500 bg-slate-50/70 dark:bg-slate-800/40">
                <th class="py-2.5 px-4 font-medium">文档名称</th>
                <th class="py-2.5 px-4 font-medium">切片模式</th>
                <th class="py-2.5 px-4 font-medium">归属部门 / 密级</th>
                <th class="py-2.5 px-4 font-medium">跨部门共享状态</th>
                <th class="py-2.5 px-4 font-medium">来源</th>
                <th class="py-2.5 px-4 font-medium text-right">操作</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-slate-100 dark:divide-slate-800">
              <tr v-for="d in filteredDocs" :key="d.id" class="hover:bg-slate-50/60 dark:hover:bg-slate-800/30">
                <td class="py-3 px-4">
                  <div class="flex items-center gap-2">
                    <span class="font-medium text-slate-800 dark:text-slate-100">{{ d.name }}</span>
                    <span
                      v-if="d.status === 'processing'"
                      class="px-1.5 py-0.5 rounded bg-amber-50 dark:bg-amber-950 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800 text-[10px]"
                    >
                      ◌ 异步向量化中
                    </span>
                    <span
                      v-else-if="d.status === 'failed'"
                      class="px-1.5 py-0.5 rounded bg-rose-50 dark:bg-rose-950 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800 text-[10px]"
                    >
                      ✕ 入库失败
                    </span>
                  </div>
                  <div class="text-[11px] text-slate-400 mt-0.5">
                    <span v-if="d.folderPath && d.folderPath !== '/'" class="font-mono text-indigo-500/80 mr-1.5">{{ d.folderPath }}</span>
                    <span>{{ d.chunkCount }} 切片 · 上传者 {{ d.ownerName }}</span>
                  </div>
                </td>
                <td class="py-3 px-4">
                  <span
                    class="px-2 py-0.5 rounded-full border text-[11px] font-medium"
                    :class="
                      d.chunkMode === 'acl'
                        ? 'bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 border-indigo-200 dark:border-indigo-800'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 border-slate-200 dark:border-slate-700'
                    "
                  >
                    {{ d.chunkMode === 'acl' ? '🛡 ACL Chunk' : '普通 Chunk' }}
                  </span>
                </td>
                <td class="py-3 px-4">
                  <div class="flex flex-wrap items-center gap-1.5">
                    <span class="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                      {{ store.deptName(d.ownerDeptId) }}
                    </span>
                    <span
                      class="px-1.5 py-0.5 rounded font-mono text-[11px] border"
                      :class="levelBadgeClass(d.acl.securityLevel)"
                    >
                      L{{ d.acl.securityLevel }}
                    </span>
                  </div>
                </td>
                <td class="py-3 px-4">
                  <div v-if="d.acl.visibility === 'public'" class="text-emerald-600 dark:text-emerald-400">全员公开</div>
                  <div v-else-if="d.acl.sharedDepts.length" class="flex flex-wrap gap-1">
                    <span
                      v-for="sd in d.acl.sharedDepts"
                      :key="sd"
                      class="px-1.5 py-0.5 rounded bg-sky-50 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300 border border-sky-200 dark:border-sky-800 text-[11px]"
                    >
                      → {{ store.deptName(sd) }}
                    </span>
                    <span class="text-[11px] text-slate-400">({{ sharePermLabel(d.acl.sharedPermission) }})</span>
                  </div>
                  <div v-else class="text-slate-400">仅本部门可见</div>
                </td>
                <td class="py-3 px-4 text-slate-500">{{ d.platform }} · {{ d.parser }}</td>
                <td class="py-3 px-4 text-right space-x-1.5">
                  <button
                    v-if="d.canManageAcl"
                    @click="openAclDrawer(d)"
                    class="px-2.5 py-1 rounded-lg border border-indigo-200 dark:border-indigo-800 bg-indigo-50/70 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100 text-xs font-medium"
                  >
                    权限与共享
                  </button>
                  <button
                    v-if="d.canManageAcl"
                    @click="removeDoc(d.id, d.name)"
                    class="px-2 py-1 rounded-lg text-slate-400 hover:text-rose-500 text-xs"
                    title="删除文档"
                  >
                    删除
                  </button>
                  <span v-else class="text-[11px] text-slate-400">
                    {{ d.isCrossDeptShare ? sharePermLabel(d.effectivePermission || 'ai_cite_only') : '只读' }}
                  </span>
                </td>
              </tr>
              <tr v-if="!filteredDocs.length">
                <td colspan="6" class="py-8 text-center text-slate-400">当前筛选下暂无已授权文档</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </template>

    <!-- ==================== TAB 2: CROSS-DEPARTMENT SHARED SPACE ==================== -->
    <template v-else>
      <div class="grid lg:grid-cols-2 gap-5 text-xs">
        <!-- Shared With My Department -->
        <div class="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          <div class="px-4 py-3 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
            <div>
              <h3 class="text-sm font-semibold">共享给本部门的文件</h3>
              <p class="text-slate-500 mt-0.5">其他部门允许跨部门共享给「{{ store.deptName(store.effectiveUser?.primaryDeptId || '') }}」的受控文件</p>
            </div>
            <span class="px-2 py-0.5 rounded-full bg-sky-50 dark:bg-sky-950 text-sky-700 dark:text-sky-300 font-medium">
              {{ store.sharedSpace.sharedWithMe.length }} 份
            </span>
          </div>
          <div class="divide-y divide-slate-100 dark:divide-slate-800">
            <div
              v-for="doc in store.sharedSpace.sharedWithMe"
              :key="doc.id"
              class="p-4 space-y-2 hover:bg-slate-50/50 dark:hover:bg-slate-800/30"
            >
              <div class="flex items-start justify-between gap-2">
                <div>
                  <div class="font-semibold text-sm">{{ doc.name }}</div>
                  <div class="text-slate-500 mt-0.5">
                    来源部门：<strong>{{ store.deptName(doc.ownerDeptId) }}</strong> · 密级 L{{ doc.acl.securityLevel }}
                  </div>
                </div>
                <span class="px-2 py-0.5 rounded bg-amber-50 dark:bg-amber-950 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800 flex-shrink-0">
                  {{ sharePermLabel(doc.acl.sharedPermission) }}
                </span>
              </div>
              <div class="flex flex-wrap gap-1.5 text-[11px] text-slate-500">
                <span class="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800">
                  🛡 单次限 {{ doc.acl.dlp.maxQuoteCharsPerTurn }} 字
                </span>
                <span class="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800">
                  🛡 累计披露上限 {{ doc.acl.dlp.maxCumulativeRevealChars }} 字
                </span>
                <span v-if="doc.acl.dlp.redactSensitiveFields" class="px-2 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300">
                  敏感字段自动脱敏
                </span>
                <span v-if="doc.acl.dlp.shareableSummaryOnly" class="px-2 py-0.5 rounded bg-purple-50 dark:bg-purple-950 text-purple-700 dark:text-purple-300">
                  仅限专用可共享摘要
                </span>
              </div>
            </div>
            <div v-if="!store.sharedSpace.sharedWithMe.length" class="py-10 text-center text-slate-400">
              暂无其他部门共享给本部门的文件
            </div>
          </div>
        </div>

        <!-- Shared Outward By Us -->
        <div class="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          <div class="px-4 py-3 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
            <div>
              <h3 class="text-sm font-semibold">本部门向外共享的文件</h3>
              <p class="text-slate-500 mt-0.5">支持随时调整 DLP 策略或一键撤回（关联切片与记忆访问权限立即失效）</p>
            </div>
            <span class="px-2 py-0.5 rounded-full bg-indigo-50 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300 font-medium">
              {{ store.sharedSpace.sharedByUs.length }} 份
            </span>
          </div>
          <div class="divide-y divide-slate-100 dark:divide-slate-800">
            <div
              v-for="doc in store.sharedSpace.sharedByUs"
              :key="doc.id"
              class="p-4 space-y-2.5"
            >
              <div class="flex items-start justify-between gap-2">
                <div>
                  <div class="font-semibold text-sm">{{ doc.name }}</div>
                  <div class="text-slate-500 mt-0.5">
                    归属 {{ store.deptName(doc.ownerDeptId) }} · {{ sharePermLabel(doc.acl.sharedPermission) }}
                  </div>
                </div>
                <div class="flex items-center gap-1.5">
                  <button
                    v-if="doc.canManageAcl"
                    @click="openAclDrawer(doc)"
                    class="px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 hover:border-indigo-500"
                  >
                    编辑策略
                  </button>
                  <button
                    v-if="doc.canManageAcl"
                    @click="revokeAll(doc.id)"
                    class="px-2.5 py-1 rounded-md bg-rose-50 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400 border border-rose-200 dark:border-rose-800 hover:bg-rose-100"
                  >
                    全部撤回
                  </button>
                </div>
              </div>
              <div class="flex flex-wrap items-center gap-1.5">
                <span class="text-slate-400">已共享给：</span>
                <span
                  v-for="sd in doc.acl.sharedDepts"
                  :key="sd"
                  class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-sky-50 dark:bg-sky-950 text-sky-700 dark:text-sky-300 border border-sky-200 dark:border-sky-800"
                >
                  <span>{{ store.deptName(sd) }}</span>
                  <button v-if="doc.canManageAcl" @click="revokeDept(doc.id, sd)" class="hover:text-rose-500" title="撤回该部门">×</button>
                </span>
              </div>
            </div>
            <div v-if="!store.sharedSpace.sharedByUs.length" class="py-10 text-center text-slate-400">
              本部门尚未向外共享文件，可在「部门知识库」中点击文档的「权限与共享」发起
            </div>
          </div>
        </div>
      </div>
    </template>

    <!-- ==================== MODAL: IMPORT DOC WITH CHUNK MODE SELECTOR ==================== -->
    <div v-if="importOpen" class="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
      <div class="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-2xl w-full shadow-2xl overflow-hidden max-h-[90vh] flex flex-col">
        <div class="px-5 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
          <div>
            <h3 class="text-sm font-semibold">添加知识并配置解析切片模式</h3>
            <p class="text-xs text-slate-500 mt-0.5">解析文档前可按安全需求选择「普通 Chunk」或「ACL Chunk」</p>
          </div>
          <button @click="importOpen = false" class="p-1 text-slate-400 hover:text-slate-600"><X class="w-4 h-4" /></button>
        </div>

        <div class="p-5 overflow-y-auto subtle-scroll space-y-4 text-xs">
          <!-- Origin Toggle -->
          <div class="flex gap-3">
            <button
              @click="importForm.origin = 'local'"
              class="flex-1 py-2 rounded-lg border font-medium"
              :class="importForm.origin === 'local' ? 'border-indigo-500 bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300' : 'border-slate-200 dark:border-slate-700'"
            >
              📄 本地文件上传
            </button>
            <button
              @click="importForm.origin = 'cloud'"
              class="flex-1 py-2 rounded-lg border font-medium"
              :class="importForm.origin === 'cloud' ? 'border-indigo-500 bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300' : 'border-slate-200 dark:border-slate-700'"
            >
              ☁ 云端文档同步
            </button>
          </div>

          <div class="grid sm:grid-cols-3 gap-3">
            <div class="space-y-1">
              <label class="font-medium">文档名称 / 文件名</label>
              <input v-model="importForm.name" placeholder="例如：Q4 研发架构评审.pdf" class="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700" />
            </div>
            <div class="space-y-1">
              <label class="font-medium">归属知识库</label>
              <select v-model="importForm.kbId" class="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
                <option v-for="kb in store.kbs" :key="kb.id" :value="kb.id">{{ kb.name }}</option>
              </select>
            </div>
            <div class="space-y-1">
              <label class="font-medium">文件夹路径（可选，便于对话 @ 按文件夹检索）</label>
              <input v-model="importForm.folderPath" placeholder="例如：/架构评审" class="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-mono" />
            </div>
          </div>

          <!-- CRITICAL REQUIREMENT #1: Standard Chunk vs ACL Chunk Selector with Clear Explanations -->
          <div class="space-y-2">
            <label class="font-semibold text-slate-800 dark:text-slate-100">选择切片模式（解析入库前设定）</label>
            <div class="grid sm:grid-cols-2 gap-3">
              <button
                type="button"
                @click="importForm.chunkMode = 'standard'"
                class="text-left p-3.5 rounded-xl border transition-all space-y-1.5"
                :class="
                  importForm.chunkMode === 'standard'
                    ? 'border-indigo-500 bg-indigo-50/50 dark:bg-indigo-950/40 ring-1 ring-indigo-500'
                    : 'border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/30 hover:border-slate-400'
                "
              >
                <div class="flex items-center justify-between font-semibold">
                  <span>普通 Chunk（常规切片）</span>
                  <span v-if="importForm.chunkMode === 'standard'" class="text-indigo-600">✓</span>
                </div>
                <p class="text-slate-500 leading-relaxed">
                  仅做常规语义切分与向量化，不写入细粒度密级/部门元数据；解析速度最快、存储开销最低。适合<strong>公开资料、通用手册或个人单机知识库</strong>。
                </p>
              </button>

              <button
                type="button"
                @click="importForm.chunkMode = 'acl'"
                class="text-left p-3.5 rounded-xl border transition-all space-y-1.5"
                :class="
                  importForm.chunkMode === 'acl'
                    ? 'border-indigo-500 bg-indigo-50/50 dark:bg-indigo-950/40 ring-1 ring-indigo-500'
                    : 'border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/30 hover:border-slate-400'
                "
              >
                <div class="flex items-center justify-between font-semibold">
                  <span>🛡 ACL Chunk（安全权限切片 · 推荐）</span>
                  <span v-if="importForm.chunkMode === 'acl'" class="text-indigo-600">✓</span>
                </div>
                <p class="text-slate-500 leading-relaxed">
                  解析阶段将<strong>部门标签、密级 (L1–L4)、跨部门白名单与 DLP 防泄漏策略</strong>下沉到每个切片；检索前执行数据库级硬过滤，后续改权限毫秒级热更新无需重算向量。
                </p>
              </button>
            </div>
          </div>

          <!-- ACL Options when ACL Chunk is chosen -->
          <div v-if="importForm.chunkMode === 'acl'" class="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-800 grid sm:grid-cols-3 gap-3">
            <div class="space-y-1">
              <label class="font-medium">归属部门</label>
              <select v-model="importForm.ownerDeptId" class="w-full px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700">
                <option v-for="d in store.departments" :key="d.id" :value="d.id">{{ d.name }}</option>
              </select>
            </div>
            <div class="space-y-1">
              <label class="font-medium">文档密级门槛</label>
              <select v-model.number="importForm.securityLevel" class="w-full px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700">
                <option :value="1">L1 · 公开</option>
                <option :value="2">L2 · 内部</option>
                <option :value="3">L3 · 受限</option>
                <option :value="4">L4 · 机密</option>
              </select>
            </div>
            <div class="space-y-1">
              <label class="font-medium">初始可见范围</label>
              <select v-model="importForm.visibility" class="w-full px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700">
                <option value="department">仅本部门可见</option>
                <option value="private">仅本人可见</option>
                <option value="public">全员公开</option>
              </select>
            </div>
          </div>

          <div class="space-y-1">
            <label class="font-medium">文档正文片段（用于生成真实切片便于即时测试 ACL 检索）</label>
            <textarea
              v-model="importForm.sampleContent"
              rows="3"
              placeholder="粘贴一段测试文本（可用空行分隔成多个切片），入库后即可在对话中立即测试不同部门账号的检索权限..."
              class="w-full p-3 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 focus:outline-none focus:border-indigo-500"
            />
          </div>
        </div>

        <div class="px-5 py-3 border-t border-slate-100 dark:border-slate-800 flex justify-end gap-2 bg-slate-50/60 dark:bg-slate-800/40 text-xs">
          <button @click="importOpen = false" class="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700">取消</button>
          <button @click="submitImport" class="px-4 py-1.5 rounded-lg bg-indigo-600 text-white font-medium hover:bg-indigo-500">
            按「{{ importForm.chunkMode === 'acl' ? 'ACL Chunk' : '普通 Chunk' }}」解析入库
          </button>
        </div>
      </div>
    </div>

    <!-- ==================== MODAL: DOCUMENT ACL + CROSS-DEPT SHARE + DLP POLICY ==================== -->
    <div v-if="aclDoc" class="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
      <div class="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-2xl w-full shadow-2xl overflow-hidden max-h-[90vh] flex flex-col">
        <div class="px-5 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
          <div>
            <h3 class="text-sm font-semibold">文档权限、跨部门共享与 DLP 防泄漏策略</h3>
            <p class="text-xs text-slate-500 mt-0.5 truncate">{{ aclDoc.name }}（保存后毫秒级热更新所有下属切片）</p>
          </div>
          <button @click="aclDoc = null" class="p-1 text-slate-400 hover:text-slate-600"><X class="w-4 h-4" /></button>
        </div>

        <div class="p-5 overflow-y-auto subtle-scroll space-y-4 text-xs">
          <!-- Basic ACL -->
          <div class="grid sm:grid-cols-3 gap-3">
            <div class="space-y-1">
              <label class="font-medium">切片模式</label>
              <select v-model="aclDraft.chunkMode" class="w-full px-2.5 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
                <option value="acl">🛡 ACL Chunk（硬过滤）</option>
                <option value="standard">普通 Chunk</option>
              </select>
            </div>
            <div class="space-y-1">
              <label class="font-medium">文档密级门槛</label>
              <select v-model.number="aclDraft.securityLevel" class="w-full px-2.5 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
                <option :value="1">L1 · 公开</option>
                <option :value="2">L2 · 内部</option>
                <option :value="3">L3 · 受限</option>
                <option :value="4">L4 · 机密</option>
              </select>
            </div>
            <div class="space-y-1">
              <label class="font-medium">基础可见性</label>
              <select v-model="aclDraft.visibility" class="w-full px-2.5 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
                <option value="private">仅本人可见</option>
                <option value="department">仅本部门可见</option>
                <option value="shared">允许跨部门共享</option>
                <option value="public">全员公开</option>
              </select>
            </div>
          </div>

          <!-- Cross-Department Target Selection (Direct Effective by L3/Owner!) -->
          <div class="p-4 rounded-xl border border-sky-200 dark:border-sky-900 bg-sky-50/40 dark:bg-sky-950/20 space-y-3">
            <div class="flex items-center justify-between">
              <span class="font-semibold text-sky-900 dark:text-sky-200">跨部门共享目标部门（勾选后直接生效，可随时撤回）</span>
            </div>
            <div class="flex flex-wrap gap-2">
              <label
                v-for="d in otherDepartments"
                :key="d.id"
                class="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border cursor-pointer transition-colors"
                :class="
                  aclDraft.sharedDepts.includes(d.id)
                    ? 'border-sky-500 bg-sky-100/70 dark:bg-sky-900/50 text-sky-800 dark:text-sky-200 font-medium'
                    : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900'
                "
              >
                <input type="checkbox" :value="d.id" v-model="aclDraft.sharedDepts" class="accent-sky-600" />
                <span>{{ d.name }}</span>
              </label>
            </div>

            <div class="grid sm:grid-cols-2 gap-3 pt-1">
              <div class="space-y-1">
                <label class="font-medium">跨部门共享权限等级</label>
                <select v-model="aclDraft.sharedPermission" class="w-full px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700">
                  <option value="ai_cite_only">仅 AI 检索引用（受严格 DLP 保护）</option>
                  <option value="read_only">可阅读原文（禁止下载，受 DLP 保护）</option>
                  <option value="read_download">可阅读与下载原文件</option>
                </select>
              </div>
              <div class="space-y-1">
                <label class="font-medium">共享有效期（可选，到期自动失效）</label>
                <input
                  v-model="aclDraft.shareExpiresAt"
                  type="date"
                  class="w-full px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700"
                />
              </div>
            </div>
          </div>

          <!-- DLP Anti-Progressive-Extraction Policy (Requirement #5!) -->
          <div class="p-4 rounded-xl border border-amber-200 dark:border-amber-900 bg-amber-50/40 dark:bg-amber-950/20 space-y-3">
            <div>
              <div class="font-semibold text-amber-900 dark:text-amber-200">🛡 DLP 内容防泄漏策略（防止通过 AI 多轮套取整份文档）</div>
              <p class="text-[11px] text-amber-800/80 dark:text-amber-300/80 mt-0.5">
                禁止下载不等于禁止内容外泄。对「仅 AI 引用」与「可阅读原文」的跨部门共享文件，强制执行以下披露限制：
              </p>
            </div>

            <div class="grid sm:grid-cols-2 gap-3">
              <div class="space-y-1">
                <label class="font-medium">单次引用最大字符数</label>
                <input
                  v-model.number="aclDraft.dlp.maxQuoteCharsPerTurn"
                  type="number"
                  min="40"
                  max="1000"
                  class="w-full px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-mono"
                />
              </div>
              <div class="space-y-1">
                <label class="font-medium">跨多轮累计披露字符上限（熔断阈值）</label>
                <input
                  v-model.number="aclDraft.dlp.maxCumulativeRevealChars"
                  type="number"
                  min="120"
                  max="5000"
                  class="w-full px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-mono"
                />
              </div>
            </div>

            <div class="grid sm:grid-cols-2 gap-2.5">
              <label class="flex items-center gap-2 p-2.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 cursor-pointer">
                <input type="checkbox" v-model="aclDraft.dlp.redactSensitiveFields" class="accent-amber-600" />
                <span>自动脱敏敏感字段（手机/证件/密钥/金额）</span>
              </label>
              <label class="flex items-center gap-2 p-2.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 cursor-pointer">
                <input type="checkbox" v-model="aclDraft.dlp.shareableSummaryOnly" class="accent-amber-600" />
                <span>仅暴露专用可共享摘要（屏蔽原始切片）</span>
              </label>
            </div>

            <div class="space-y-1">
              <label class="font-medium">专用可共享安全摘要（开启“仅暴露摘要”或触发累计熔断时返回）</label>
              <textarea
                v-model="aclDraft.dlp.shareableSummary"
                rows="2"
                placeholder="填写可供跨部门安全引用的高层摘要，不含具体底价、密钥或敏感明细..."
                class="w-full p-2.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700"
              />
            </div>
          </div>
        </div>

        <div class="px-5 py-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2 bg-slate-50/60 dark:bg-slate-800/40 text-xs">
          <button
            v-if="aclDoc.acl.sharedDepts.length"
            @click="revokeAll(aclDoc.id); aclDoc = null"
            class="px-3 py-1.5 rounded-lg text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40"
          >
            撤回全部跨部门共享
          </button>
          <span v-else />
          <div class="flex gap-2">
            <button @click="aclDoc = null" class="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700">取消</button>
            <button @click="saveAcl" class="px-4 py-1.5 rounded-lg bg-indigo-600 text-white font-medium hover:bg-indigo-500">
              立即生效并热更新切片
            </button>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, reactive, ref } from 'vue'
import { FolderLock, Plus, Share2, X } from 'lucide-vue-next'
import {
  waiApi,
  type ChunkMode,
  type ClearanceLevel,
  type DocVisibility,
  type KnowledgeDocument,
  type SharedPermissionLevel,
} from '@/api/wai'
import { useWaiStore } from '@/stores/wai'

const store = useWaiStore()
const mainTab = ref<'dept' | 'shared'>('dept')
const selectedKbId = ref('')
const importOpen = ref(false)
const aclDoc = ref<KnowledgeDocument | null>(null)

const filteredDocs = computed(() =>
  selectedKbId.value ? store.documents.filter((d) => d.kbId === selectedKbId.value) : store.documents,
)

const otherDepartments = computed(() =>
  store.departments.filter((d) => d.id !== aclDoc.value?.ownerDeptId),
)

const importForm = reactive({
  origin: 'local' as 'local' | 'cloud',
  name: '',
  kbId: 'kb-1',
  folderPath: '/',
  chunkMode: 'acl' as ChunkMode,
  ownerDeptId: 'dept-rd',
  securityLevel: 2 as ClearanceLevel,
  visibility: 'department' as DocVisibility,
  sampleContent: '',
})

const aclDraft = reactive({
  chunkMode: 'acl' as ChunkMode,
  securityLevel: 2 as ClearanceLevel,
  visibility: 'department' as DocVisibility,
  sharedDepts: [] as string[],
  sharedPermission: 'ai_cite_only' as SharedPermissionLevel,
  shareExpiresAt: '',
  dlp: {
    maxQuoteCharsPerTurn: 180,
    maxCumulativeRevealChars: 520,
    redactSensitiveFields: true,
    shareableSummaryOnly: false,
    shareableSummary: '',
  },
})

function levelBadgeClass(lvl: number) {
  if (lvl >= 4) return 'bg-rose-50 dark:bg-rose-950 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800'
  if (lvl === 3) return 'bg-amber-50 dark:bg-amber-950 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800'
  if (lvl === 2) return 'bg-indigo-50 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300 border-indigo-200 dark:border-indigo-800'
  return 'bg-emerald-50 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
}

function sharePermLabel(p: SharedPermissionLevel) {
  if (p === 'ai_cite_only') return '仅 AI 检索引用'
  if (p === 'read_only') return '可阅读原文'
  return '可阅读与下载'
}

function openParserSettings() {
  store.settingsTab = 'parser'
  store.currentView = 'settings'
}

function openImportModal(origin: 'local' | 'cloud') {
  importForm.origin = origin
  importForm.ownerDeptId = store.effectiveUser?.primaryDeptId || 'dept-rd'
  importOpen.value = true
}

async function submitImport() {
  if (!importForm.name.trim()) {
    store.showToast('请输入文档名称')
    return
  }
  try {
    const res = await waiApi.importDocument({
      ...importForm,
      platform: importForm.origin === 'cloud' ? '云端导入' : '本地文件',
      parser: importForm.origin === 'cloud' ? '云端结构化解析' : '内置文档解析器',
    })
    importOpen.value = false
    importForm.name = ''
    importForm.folderPath = '/'
    importForm.sampleContent = ''
    await store.refreshAuthorizedData()
    store.showToast(
      res.deduplicated
        ? `已幂等复用已有入库任务 (${res.job.id})`
        : `已推入异步向量化队列 (${res.job.id})，正在切分与生成向量...`,
    )
    // Refresh after async worker completes embedding
    window.setTimeout(() => {
      void store.refreshAuthorizedData()
    }, 900)
  } catch (err: any) {
    store.showToast(err?.message || '导入失败')
  }
}

async function removeDoc(id: string, name: string) {
  try {
    await waiApi.deleteDocument(id)
    await store.refreshAuthorizedData()
    store.showToast(`已删除文档「${name}」及其切片`)
  } catch (err: any) {
    store.showToast(err?.message || '删除失败')
  }
}

function openAclDrawer(doc: KnowledgeDocument) {
  aclDoc.value = doc
  aclDraft.chunkMode = doc.chunkMode
  aclDraft.securityLevel = doc.acl.securityLevel
  aclDraft.visibility = doc.acl.visibility
  aclDraft.sharedDepts = [...(doc.acl.sharedDepts || [])]
  aclDraft.sharedPermission = doc.acl.sharedPermission || 'ai_cite_only'
  aclDraft.shareExpiresAt = doc.acl.shareExpiresAt ? doc.acl.shareExpiresAt.slice(0, 10) : ''
  aclDraft.dlp = {
    maxQuoteCharsPerTurn: doc.acl.dlp?.maxQuoteCharsPerTurn ?? 180,
    maxCumulativeRevealChars: doc.acl.dlp?.maxCumulativeRevealChars ?? 520,
    redactSensitiveFields: doc.acl.dlp?.redactSensitiveFields !== false,
    shareableSummaryOnly: Boolean(doc.acl.dlp?.shareableSummaryOnly),
    shareableSummary: doc.acl.dlp?.shareableSummary || '',
  }
}

async function saveAcl() {
  if (!aclDoc.value) return
  try {
    await waiApi.updateDocumentAcl(aclDoc.value.id, {
      chunkMode: aclDraft.chunkMode,
      securityLevel: aclDraft.securityLevel,
      visibility: aclDraft.sharedDepts.length > 0 && aclDraft.visibility === 'department' ? 'shared' : aclDraft.visibility,
      sharedDepts: aclDraft.sharedDepts,
      sharedPermission: aclDraft.sharedPermission,
      shareExpiresAt: aclDraft.shareExpiresAt ? `${aclDraft.shareExpiresAt}T23:59:59Z` : null,
      dlp: aclDraft.dlp,
    })
    aclDoc.value = null
    await store.refreshAuthorizedData()
    store.showToast('文档 ACL、跨部门共享与 DLP 策略已立即生效')
  } catch (err: any) {
    store.showToast(err?.message || '更新失败')
  }
}

async function revokeAll(docId: string) {
  const res = await waiApi.revokeDocumentShare(docId)
  await store.refreshAuthorizedData()
  store.showToast(res.message)
}

async function revokeDept(docId: string, deptId: string) {
  const res = await waiApi.revokeDocumentShare(docId, deptId)
  await store.refreshAuthorizedData()
  store.showToast(res.message)
}
</script>
