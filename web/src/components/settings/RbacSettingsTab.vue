<template>
  <div class="space-y-4 text-xs">
    <!-- 1. Department Invite Links Generator (Recommended Employee Onboarding) -->
    <div class="rounded-2xl border border-indigo-200 dark:border-indigo-900 bg-white dark:bg-slate-900 p-5 space-y-4">
      <div>
        <div class="flex flex-wrap items-center gap-2">
          <h2 class="text-base font-semibold">部门专属注册邀请链接</h2>
          <span class="px-2 py-0.5 rounded-full bg-indigo-50 dark:bg-indigo-950 text-indigo-600 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 text-[11px] whitespace-nowrap">
            自动分配部门与权限
          </span>
        </div>
        <p class="text-slate-500 mt-1">
          生成对应部门的专属链接发给员工；员工点开注册后会自动归属该部门与权限等级，直接看到该部门下创建的知识库及跨部门共享文件。
        </p>
      </div>

      <!-- LAN Base URL Hint -->
      <div class="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2.5">
        <span class="text-slate-500 whitespace-nowrap">邀请链接访问地址（局域网可访问）：</span>
        <input
          v-model="inviteBaseOrigin"
          class="flex-1 min-w-[200px] sm:max-w-sm px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-mono"
        />
      </div>

      <!-- Generator Controls (Super Admin & Dept Admin) -->
      <div v-if="canManageInvites" class="grid sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
        <select v-model="inviteDraft.deptId" class="px-2.5 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 min-w-0">
          <option v-for="d in selectableInviteDepts" :key="d.id" :value="d.id">目标部门：{{ d.name }}</option>
        </select>
        <select v-model="inviteDraft.role" @change="syncInviteClearance" class="px-2.5 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 min-w-0">
          <option value="viewer">L1 · 只读成员</option>
          <option value="contributor">L2 · 知识协作者</option>
          <option v-if="isEffectiveSuperAdmin" value="dept_admin">L3 · 部门管理员</option>
        </select>
        <select v-model.number="inviteDraft.clearanceLevel" class="px-2.5 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 min-w-0">
          <option :value="1">密级：L1 公开</option>
          <option :value="2">密级：L2 内部</option>
          <option :value="3">密级：L3 受限</option>
        </select>
        <select v-model.number="inviteDraft.expireDays" class="px-2.5 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 min-w-0">
          <option :value="7">7 天有效</option>
          <option :value="30">30 天有效</option>
          <option :value="0">永久有效</option>
        </select>
        <button
          @click="createInvite"
          class="px-3.5 py-2 rounded-lg bg-indigo-600 text-white font-medium hover:bg-indigo-500 whitespace-nowrap sm:col-span-2 lg:col-span-1"
        >
          + 生成邀请链接
        </button>
      </div>

      <!-- Active Invite Links List -->
      <div v-if="invites.length" class="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div
          v-for="inv in invites"
          :key="inv.code"
          class="p-3 bg-slate-50/40 dark:bg-slate-800/20 flex flex-wrap items-center justify-between gap-3"
        >
          <div class="space-y-1 min-w-0">
            <div class="flex flex-wrap items-center gap-2">
              <span class="font-semibold text-sm">{{ store.deptName(inv.deptId) }}</span>
              <span class="px-1.5 py-0.5 rounded bg-indigo-50 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 font-mono">
                L{{ inv.clearanceLevel }} · {{ store.roleLabel(inv.role) }}
              </span>
              <span class="text-slate-400">已注册 {{ inv.usedCount }} 人</span>
            </div>
            <div class="font-mono text-[11px] text-slate-500 break-all">
              {{ buildInviteUrl(inv.code) }}
            </div>
          </div>
          <div class="flex items-center gap-2 flex-shrink-0">
            <button
              @click="copyInviteUrl(inv.code)"
              class="px-3 py-1.5 rounded-lg bg-indigo-600 text-white font-medium hover:bg-indigo-500"
            >
              复制邀请链接
            </button>
            <button
              v-if="canManageInvites"
              @click="removeInvite(inv.code)"
              class="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-rose-500"
            >
              停用
            </button>
          </div>
        </div>
      </div>
      <div v-else class="text-center py-4 text-slate-400 border border-dashed border-slate-200 dark:border-slate-700 rounded-xl">
        {{ canManageInvites ? '尚未生成邀请链接，点击上方「+ 生成邀请链接」即可复制发给对应部门同事' : '当前部门暂无可用邀请链接（仅部门管理员或系统管理员可生成）' }}
      </div>
    </div>

    <!-- 2. Pending Registration Approvals (Super Admin Only) -->
    <div
      v-if="isEffectiveSuperAdmin && pendingUsers.length"
      class="rounded-2xl border border-amber-300 dark:border-amber-800 bg-amber-50/40 dark:bg-amber-950/20 p-5 space-y-3"
    >
      <div class="flex items-center justify-between">
        <h3 class="text-sm font-semibold text-amber-900 dark:text-amber-200">
          待审批的员工注册申请（{{ pendingUsers.length }}）
        </h3>
      </div>
      <div class="space-y-2">
        <div
          v-for="u in pendingUsers"
          :key="u.id"
          class="p-3 rounded-xl bg-white dark:bg-slate-900 border border-amber-200 dark:border-amber-900 flex flex-wrap items-center justify-between gap-3"
        >
          <div>
            <span class="font-semibold text-sm">{{ u.displayName }}</span>
            <span class="font-mono text-slate-400 ml-2">@{{ u.username }}</span>
            <span class="text-slate-500 ml-2">申请加入：{{ store.deptName(u.primaryDeptId) }}</span>
          </div>
          <div class="flex flex-wrap items-center gap-2">
            <select v-model="u.primaryDeptId" class="px-2 py-1 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
              <option v-for="d in store.departments" :key="d.id" :value="d.id">{{ d.name }}</option>
            </select>
            <select v-model="u.role" class="px-2 py-1 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
              <option value="viewer">L1 只读</option>
              <option value="contributor">L2 协作者</option>
              <option value="dept_admin">L3 部门管理</option>
            </select>
            <button @click="approvePending(u)" class="px-3 py-1 rounded-lg bg-emerald-600 text-white font-medium hover:bg-emerald-500">
              批准开通
            </button>
            <button @click="removeUser(u.id)" class="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-rose-500">
              驳回
            </button>
          </div>
        </div>
      </div>
    </div>

    <!-- 3. Department Tags Management (Super Admin Only) -->
    <div v-if="isEffectiveSuperAdmin" class="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
      <div>
        <h2 class="text-base font-semibold">部门标签体系</h2>
        <p class="text-slate-500 mt-0.5">用于绑定账号归属、文档切片 ACL 隔离及跨部门共享空间精准授权</p>
      </div>

      <div class="flex flex-wrap gap-2">
        <div
          v-for="d in store.departments"
          :key="d.id"
          class="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 flex items-center gap-2"
        >
          <span class="font-semibold">{{ d.name }}</span>
          <span class="font-mono text-[11px] text-slate-400">{{ d.code }}</span>
          <button v-if="isSuperAdmin" @click="deleteDept(d.id)" class="text-slate-400 hover:text-rose-500 ml-1" title="删除部门">×</button>
        </div>
      </div>

      <div v-if="isSuperAdmin" class="flex flex-wrap gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
        <input v-model="deptDraft.name" placeholder="新部门名称，如 解决方案部" class="px-3 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700" />
        <input v-model="deptDraft.code" placeholder="编码，如 SOL" class="w-28 px-3 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-mono" />
        <button @click="createDept" class="px-3.5 py-1.5 rounded-lg bg-indigo-600 text-white font-medium hover:bg-indigo-500">
          + 新增部门标签
        </button>
      </div>
    </div>

    <!-- 4. Active Accounts & Permissions Table (Super Admin Only) -->
    <div v-if="isEffectiveSuperAdmin" class="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 class="text-base font-semibold">正式账号与权限等级（L1–L4）</h2>
          <p class="text-slate-500 mt-0.5">支持直接新建账号，或随时调整已注册员工的所属部门与权限等级。</p>
        </div>
        <button
          v-if="isSuperAdmin"
          @click="showCreateUser = !showCreateUser"
          class="px-3.5 py-1.5 rounded-lg bg-indigo-600 text-white font-medium hover:bg-indigo-500"
        >
          + 手动新建账号
        </button>
      </div>

      <!-- Create Account Form -->
      <div
        v-if="showCreateUser && isSuperAdmin"
        class="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-indigo-200 dark:border-indigo-900 space-y-3"
      >
        <div class="font-semibold text-indigo-700 dark:text-indigo-300">手动创建员工账号</div>
        <div class="grid sm:grid-cols-3 gap-3">
          <input v-model="userDraft.username" placeholder="登录用户名" class="px-3 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700" />
          <input v-model="userDraft.password" type="password" placeholder="初始密码 (至少 4 位)" class="px-3 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700" />
          <input v-model="userDraft.displayName" placeholder="员工姓名" class="px-3 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700" />
        </div>
        <div class="grid sm:grid-cols-3 gap-3">
          <select v-model="userDraft.role" @change="syncDefaultClearance" class="px-3 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700">
            <option value="viewer">L1 · 只读成员 (viewer)</option>
            <option value="contributor">L2 · 知识协作者 (contributor)</option>
            <option value="dept_admin">L3 · 部门管理员 (dept_admin)</option>
            <option value="super_admin">L4 · 超级管理员 (super_admin)</option>
          </select>
          <select v-model.number="userDraft.clearanceLevel" class="px-3 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700">
            <option :value="1">可读最高密级：L1 公开</option>
            <option :value="2">可读最高密级：L2 内部</option>
            <option :value="3">可读最高密级：L3 受限</option>
            <option :value="4">可读最高密级：L4 机密</option>
          </select>
          <select v-model="userDraft.primaryDeptId" class="px-3 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700">
            <option v-for="d in store.departments" :key="d.id" :value="d.id">主部门：{{ d.name }}</option>
          </select>
        </div>
        <div class="flex justify-end gap-2">
          <button @click="showCreateUser = false" class="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700">取消</button>
          <button @click="createUser" class="px-4 py-1.5 rounded-lg bg-indigo-600 text-white font-medium hover:bg-indigo-500">创建账号</button>
        </div>
      </div>

      <!-- Users Table -->
      <div class="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-xl">
        <table class="w-full text-left border-collapse">
          <thead>
            <tr class="border-b border-slate-100 dark:border-slate-800 text-slate-500 bg-slate-50/70 dark:bg-slate-800/40 whitespace-nowrap">
              <th class="py-2.5 px-4 font-medium">账号 / 姓名</th>
              <th class="py-2.5 px-4 font-medium">角色与密级等级</th>
              <th class="py-2.5 px-4 font-medium">归属部门标签</th>
              <th class="py-2.5 px-4 font-medium text-right">操作</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-slate-100 dark:divide-slate-800">
            <tr v-for="u in activeUsers" :key="u.id" class="hover:bg-slate-50/50 dark:hover:bg-slate-800/30">
              <td class="py-3 px-4 whitespace-nowrap">
                <div class="font-semibold">{{ u.displayName }}</div>
                <div class="font-mono text-[11px] text-slate-400">@{{ u.username }}</div>
              </td>
              <td class="py-3 px-4 whitespace-nowrap">
                <div class="flex items-center gap-1.5">
                  <span class="px-2 py-0.5 rounded font-mono bg-indigo-50 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800">
                    L{{ u.clearanceLevel }}
                  </span>
                  <span>{{ store.roleLabel(u.role) }}</span>
                </div>
              </td>
              <td class="py-3 px-4 whitespace-nowrap">
                <span class="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-medium">
                  {{ store.deptName(u.primaryDeptId) }}
                </span>
              </td>
              <td class="py-3 px-4 text-right space-x-2 whitespace-nowrap">
                <button
                  v-if="isSuperAdmin"
                  @click="openEditUser(u)"
                  class="px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 hover:border-indigo-500 whitespace-nowrap"
                >
                  调部门/改密
                </button>
                <button
                  v-if="isSuperAdmin && u.id !== store.realUser?.id"
                  @click="removeUser(u.id)"
                  class="text-slate-400 hover:text-rose-500 whitespace-nowrap"
                >
                  删除
                </button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <!-- Edit User Modal (Change Dept / Role / Password) -->
    <div v-if="editingUser" class="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
      <div class="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-md w-full p-5 space-y-4">
        <div class="font-semibold text-sm">编辑账号：{{ editingUser.displayName }} (@{{ editingUser.username }})</div>
        <div class="space-y-3">
          <div class="space-y-1">
            <label class="font-medium">所属主部门</label>
            <select v-model="editForm.primaryDeptId" class="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
              <option v-for="d in store.departments" :key="d.id" :value="d.id">{{ d.name }}</option>
            </select>
          </div>
          <div class="grid grid-cols-2 gap-3">
            <div class="space-y-1">
              <label class="font-medium">角色</label>
              <select v-model="editForm.role" class="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
                <option value="viewer">L1 只读成员</option>
                <option value="contributor">L2 知识协作者</option>
                <option value="dept_admin">L3 部门管理员</option>
                <option value="super_admin">L4 超级管理员</option>
              </select>
            </div>
            <div class="space-y-1">
              <label class="font-medium">最高可读密级</label>
              <select v-model.number="editForm.clearanceLevel" class="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
                <option :value="1">L1 公开</option>
                <option :value="2">L2 内部</option>
                <option :value="3">L3 受限</option>
                <option :value="4">L4 机密</option>
              </select>
            </div>
          </div>
          <div class="space-y-1">
            <label class="font-medium">重置密码（留空则不修改）</label>
            <input v-model="editForm.password" type="password" placeholder="输入新密码（至少 4 位）" class="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700" />
          </div>
        </div>
        <div class="flex justify-end gap-2 pt-2">
          <button @click="editingUser = null" class="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700">取消</button>
          <button @click="saveUserEdit" class="px-4 py-1.5 rounded-lg bg-indigo-600 text-white font-medium hover:bg-indigo-500">保存修改</button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { waiApi, type ClearanceLevel, type DeptInviteLink, type UserRoleCode, type WaiUser } from '@/api/wai'
import { useWaiStore } from '@/stores/wai'

const store = useWaiStore()
const isSuperAdmin = computed(() => store.realUser?.role === 'super_admin')
const isEffectiveSuperAdmin = computed(() => store.effectiveUser?.role === 'super_admin')
const canManageInvites = computed(
  () => isEffectiveSuperAdmin.value || store.effectiveUser?.role === 'dept_admin',
)
const selectableInviteDepts = computed(() => {
  if (isEffectiveSuperAdmin.value) return store.departments
  return store.departments.filter((d) => d.id === store.effectiveUser?.primaryDeptId)
})

const activeUsers = computed(() => store.users.filter((u) => u.status === 'active'))
const pendingUsers = computed(() => store.users.filter((u) => u.status === 'pending'))

const invites = ref<DeptInviteLink[]>([])
const inviteBaseOrigin = ref(window.location.origin)
const showCreateUser = ref(false)
const editingUser = ref<WaiUser | null>(null)

const inviteDraft = reactive({
  deptId: 'dept-rd',
  role: 'contributor' as UserRoleCode,
  clearanceLevel: 2 as ClearanceLevel,
  expireDays: 7,
})

const deptDraft = reactive({ name: '', code: '' })
const userDraft = reactive({
  username: '',
  password: '',
  displayName: '',
  role: 'contributor' as UserRoleCode,
  clearanceLevel: 2 as ClearanceLevel,
  primaryDeptId: 'dept-rd',
})

const editForm = reactive({
  primaryDeptId: 'dept-rd',
  role: 'contributor' as UserRoleCode,
  clearanceLevel: 2 as ClearanceLevel,
  password: '',
})

function syncInviteClearance() {
  const map: Record<UserRoleCode, ClearanceLevel> = { viewer: 1, contributor: 2, dept_admin: 3, super_admin: 4 }
  inviteDraft.clearanceLevel = map[inviteDraft.role]
}

function syncDefaultClearance() {
  const map: Record<UserRoleCode, ClearanceLevel> = { viewer: 1, contributor: 2, dept_admin: 3, super_admin: 4 }
  userDraft.clearanceLevel = map[userDraft.role]
}

function buildInviteUrl(code: string) {
  return `${inviteBaseOrigin.value.replace(/\/+$/, '')}/?invite=${code}`
}

async function copyInviteUrl(code: string) {
  const url = buildInviteUrl(code)
  try {
    await navigator.clipboard.writeText(url)
    store.showToast('部门邀请链接已复制，可直接发到对应部门群！')
  } catch {
    store.showToast(`请手动复制：${url}`)
  }
}

async function loadInvitesAndNetwork() {
  try {
    const [invRes, netRes] = await Promise.all([waiApi.listInvites(), waiApi.getNetworkInfo()])
    invites.value = invRes.invites
    if (netRes.recommendedOrigin) {
      inviteBaseOrigin.value = netRes.recommendedOrigin
    }
    if (selectableInviteDepts.value.length) {
      inviteDraft.deptId = selectableInviteDepts.value[0].id
    }
  } catch {
    // ignore
  }
}

async function createInvite() {
  try {
    await waiApi.createInvite({ ...inviteDraft })
    await loadInvitesAndNetwork()
    store.showToast('部门专属邀请链接已生成')
  } catch (err: any) {
    store.showToast(err?.message || '生成失败')
  }
}

async function removeInvite(code: string) {
  await waiApi.deleteInvite(code)
  await loadInvitesAndNetwork()
  store.showToast('已停用该邀请链接')
}

async function approvePending(u: WaiUser) {
  const clearanceMap: Record<UserRoleCode, ClearanceLevel> = { viewer: 1, contributor: 2, dept_admin: 3, super_admin: 4 }
  await waiApi.approveUser(u.id, {
    role: u.role,
    clearanceLevel: clearanceMap[u.role] || 1,
    primaryDeptId: u.primaryDeptId,
  })
  await store.refreshAuthorizedData()
  const me = await waiApi.getMe()
  store.switchableUsers = me.switchableUsers || []
  store.showToast(`已批准「${u.displayName}」并分配「${store.deptName(u.primaryDeptId)}」权限`)
}

async function createDept() {
  if (!deptDraft.name.trim()) return
  await waiApi.createDepartment({ name: deptDraft.name.trim(), code: deptDraft.code.trim() })
  deptDraft.name = ''
  deptDraft.code = ''
  await store.refreshAuthorizedData()
  store.showToast('部门标签已创建')
}

async function deleteDept(id: string) {
  await waiApi.deleteDepartment(id)
  await store.refreshAuthorizedData()
  store.showToast('部门标签已删除')
}

async function createUser() {
  try {
    await waiApi.createUser({ ...userDraft })
    showCreateUser.value = false
    userDraft.username = ''
    userDraft.password = ''
    userDraft.displayName = ''
    await store.refreshAuthorizedData()
    const me = await waiApi.getMe()
    store.switchableUsers = me.switchableUsers || []
    store.showToast('员工账号创建成功')
  } catch (err: any) {
    store.showToast(err?.message || '创建失败')
  }
}

function openEditUser(u: WaiUser) {
  editingUser.value = u
  editForm.primaryDeptId = u.primaryDeptId
  editForm.role = u.role
  editForm.clearanceLevel = u.clearanceLevel
  editForm.password = ''
}

async function saveUserEdit() {
  if (!editingUser.value) return
  await waiApi.updateUser(editingUser.value.id, {
    primaryDeptId: editForm.primaryDeptId,
    role: editForm.role,
    clearanceLevel: editForm.clearanceLevel,
    ...(editForm.password.trim() ? { password: editForm.password.trim() } : {}),
  })
  editingUser.value = null
  await store.refreshAuthorizedData()
  const me = await waiApi.getMe()
  store.switchableUsers = me.switchableUsers || []
  store.showToast('账号权限与密码已更新')
}

async function removeUser(id: string) {
  await waiApi.deleteUser(id)
  await store.refreshAuthorizedData()
  store.showToast('已删除账号')
}

onMounted(() => {
  void loadInvitesAndNetwork()
})
</script>
