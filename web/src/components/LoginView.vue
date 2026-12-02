<template>
  <div class="min-h-screen w-full flex items-center justify-center bg-slate-50 dark:bg-slate-950 p-4">
    <div class="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xl p-6 space-y-5">
      <!-- Brand -->
      <div class="flex items-center gap-3">
        <div class="w-10 h-10 rounded-xl bg-indigo-600 text-white flex items-center justify-center shadow-sm">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M3 7l3.5 10L10 9l3.5 8L17 7" />
            <circle cx="20" cy="7" r="1.5" fill="currentColor" stroke="none" />
            <path d="M20 11v6" />
          </svg>
        </div>
        <div>
          <div class="flex items-center gap-2">
            <h1 class="text-lg font-bold tracking-tight">{{ brandName }}</h1>
            <span class="text-xs px-1.5 py-0.5 rounded bg-indigo-50 dark:bg-indigo-950 text-indigo-600 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800">
              知识库工作台
            </span>
          </div>
          <p class="text-xs text-slate-500 mt-0.5">切片级 ACL 隔离 · 跨部门受控共享空间</p>
        </div>
      </div>

      <!-- Mode Tabs: Login | Employee Register -->
      <div class="grid grid-cols-2 rounded-xl bg-slate-100 dark:bg-slate-800 p-1 text-xs font-medium">
        <button
          type="button"
          @click="mode = 'login'; errorMsg = ''; successMsg = ''"
          class="py-2 rounded-lg transition-colors"
          :class="mode === 'login' ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs' : 'text-slate-500'"
        >
          账号登录
        </button>
        <button
          type="button"
          @click="mode = 'register'; errorMsg = ''; successMsg = ''"
          class="py-2 rounded-lg transition-colors"
          :class="mode === 'register' ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs' : 'text-slate-500'"
        >
          注册
        </button>
      </div>

      <!-- ==================== LOGIN FORM ==================== -->
      <form v-if="mode === 'login'" @submit.prevent="submitLogin" class="space-y-4 text-xs">
        <div class="space-y-1.5">
          <label class="font-medium text-slate-700 dark:text-slate-300">账号</label>
          <input
            v-model="loginForm.username"
            required
            autocomplete="username"
            placeholder="请输入账号"
            class="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm focus:outline-none focus:border-indigo-500"
          />
        </div>

        <div class="space-y-1.5">
          <label class="font-medium text-slate-700 dark:text-slate-300">密码</label>
          <input
            v-model="loginForm.password"
            type="password"
            required
            autocomplete="current-password"
            placeholder="请输入密码"
            class="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm focus:outline-none focus:border-indigo-500"
          />
        </div>

        <div v-if="errorMsg" class="p-2.5 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-600 dark:text-rose-400">
          {{ errorMsg }}
        </div>

        <button
          type="submit"
          :disabled="loading"
          class="w-full py-2.5 rounded-xl bg-indigo-600 text-white text-sm font-medium hover:bg-indigo-500 disabled:opacity-50 transition-colors"
        >
          {{ loading ? '登录中...' : '登录工作台' }}
        </button>
      </form>

      <!-- ==================== EMPLOYEE REGISTER FORM ==================== -->
      <form v-else @submit.prevent="submitRegister" class="space-y-3.5 text-xs">
        <!-- Verified Department Invite Banner -->
        <div
          v-if="verifiedInvite"
          class="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200 space-y-1"
        >
          <div class="font-semibold">✓ 已验证部门专属邀请链接</div>
          <div>
            注册完成后将自动加入 <strong>{{ verifiedInvite.deptName }}</strong>，获得
            <strong>L{{ verifiedInvite.clearanceLevel }} · {{ roleText(verifiedInvite.role) }}</strong> 权限并直接进入工作台。
          </div>
        </div>

        <!-- Optional Invite Code Input -->
        <div class="space-y-1">
          <label class="font-medium text-slate-700 dark:text-slate-300">部门邀请码（可选，填写可免审批自动加入对应部门）</label>
          <div class="flex gap-2">
            <input
              v-model="regForm.inviteCode"
              placeholder="如 WAI-RD-8F3A2B（通过邀请链接打开会自动填入）"
              @blur="checkInviteCode"
              class="flex-1 px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-mono focus:outline-none focus:border-indigo-500"
            />
            <button
              type="button"
              @click="checkInviteCode"
              class="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 hover:border-indigo-500"
            >
              校验
            </button>
          </div>
        </div>

        <div class="grid grid-cols-2 gap-3">
          <div class="space-y-1">
            <label class="font-medium">真实姓名 / 昵称</label>
            <input
              v-model="regForm.displayName"
              required
              placeholder="如 李明"
              class="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 focus:outline-none focus:border-indigo-500"
            />
          </div>
          <div class="space-y-1">
            <label class="font-medium">登录账号</label>
            <input
              v-model="regForm.username"
              required
              placeholder="如 liming"
              class="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 focus:outline-none focus:border-indigo-500"
            />
          </div>
        </div>

        <div class="space-y-1">
          <label class="font-medium">设置登录密码（至少 6 位）</label>
          <input
            v-model="regForm.password"
            type="password"
            required
            minlength="6"
            placeholder="请设置密码"
            class="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 focus:outline-none focus:border-indigo-500"
          />
        </div>

        <!-- Department selector only shown when registering without invite code -->
        <div v-if="!verifiedInvite" class="space-y-1">
          <label class="font-medium">申请加入的部门（无邀请码需管理员审批）</label>
          <select
            v-model="regForm.primaryDeptId"
            class="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 focus:outline-none focus:border-indigo-500"
          >
            <option v-for="d in publicDepartments" :key="d.id" :value="d.id">{{ d.name }}</option>
          </select>
        </div>

        <div v-if="errorMsg" class="p-2.5 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-600 dark:text-rose-400">
          {{ errorMsg }}
        </div>
        <div v-if="successMsg" class="p-2.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 leading-relaxed">
          {{ successMsg }}
        </div>

        <button
          type="submit"
          :disabled="loading"
          class="w-full py-2.5 rounded-xl bg-indigo-600 text-white text-sm font-medium hover:bg-indigo-500 disabled:opacity-50 transition-colors"
        >
          {{
            loading
              ? '提交中...'
              : verifiedInvite
                ? `注册并自动加入「${verifiedInvite.deptName}」`
                : '提交注册申请（待管理员审批）'
          }}
        </button>
      </form>
    </div>
  </div>
</template>

<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue'
import { waiApi, type VerifiedInviteInfo } from '@/api/wai'
import { useWaiStore } from '@/stores/wai'

const store = useWaiStore()
const mode = ref<'login' | 'register'>('login')
const brandName = ref('wAi')
const publicDepartments = ref<Array<{ id: string; name: string; code: string }>>([])
const verifiedInvite = ref<VerifiedInviteInfo | null>(null)

const loading = ref(false)
const errorMsg = ref('')
const successMsg = ref('')

const loginForm = reactive({ username: '', password: '' })
const regForm = reactive({
  username: '',
  password: '',
  displayName: '',
  inviteCode: '',
  primaryDeptId: '',
})

function roleText(role: string) {
  if (role === 'dept_admin') return '部门管理员'
  if (role === 'contributor') return '知识协作者'
  return '只读成员'
}

async function checkInviteCode() {
  const code = regForm.inviteCode.trim().toUpperCase()
  if (!code) {
    verifiedInvite.value = null
    return
  }
  errorMsg.value = ''
  try {
    const res = await waiApi.verifyInvite(code)
    verifiedInvite.value = res.data
  } catch (err: any) {
    verifiedInvite.value = null
    errorMsg.value = err?.message || '邀请码无效'
  }
}

async function submitLogin() {
  loading.value = true
  errorMsg.value = ''
  try {
    await store.login(loginForm.username.trim(), loginForm.password)
  } catch (err: any) {
    errorMsg.value = err?.message || '登录失败'
  } finally {
    loading.value = false
  }
}

async function submitRegister() {
  loading.value = true
  errorMsg.value = ''
  successMsg.value = ''
  try {
    const res = await waiApi.register({
      username: regForm.username.trim(),
      password: regForm.password,
      displayName: regForm.displayName.trim(),
      inviteCode: regForm.inviteCode.trim() || undefined,
      primaryDeptId: regForm.primaryDeptId || undefined,
    })
    if (res.data.pendingApproval) {
      successMsg.value = res.message || '注册申请已提交，等待管理员审批。'
      regForm.password = ''
    } else {
      // Remove ?invite= from URL cleanly after auto-login
      window.history.replaceState({}, '', window.location.pathname)
      await store.completeInviteRegistration(res.data)
    }
  } catch (err: any) {
    errorMsg.value = err?.message || '注册失败'
  } finally {
    loading.value = false
  }
}

onMounted(async () => {
  try {
    const info = await waiApi.getPublicInfo()
    brandName.value = info.data.brandName || 'wAi'
    publicDepartments.value = info.data.departments || []
    if (publicDepartments.value.length) {
      regForm.primaryDeptId = publicDepartments.value[0].id
    }
  } catch {
    // ignore
  }

  // Auto-detect ?invite=CODE from shared department invite link
  const params = new URLSearchParams(window.location.search)
  const code = params.get('invite')
  if (code) {
    mode.value = 'register'
    regForm.inviteCode = code.trim().toUpperCase()
    await checkInviteCode()
  }
})
</script>
