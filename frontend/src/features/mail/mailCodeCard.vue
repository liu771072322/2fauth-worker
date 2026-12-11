<template>
  <div class="mail-code-card" @click.stop @mousedown.stop @touchstart.stop>
    <h4 class="mail-code-label">
      邮箱验证码
      <MailProviderBadge v-if="boundMailbox" :provider="boundMailbox.provider" />
    </h4>
    <template v-if="result">
      <button class="mail-code" type="button" aria-label="复制邮件验证码" @click="copyCode">{{ result.code }}</button>
      <div class="mail-receive-time">获取时间 {{ receiveTime }}</div>
    </template>
    <el-button v-if="!boundMailbox" size="small" @click="openBinding">绑定收件邮箱</el-button>
    <template v-else>
      <el-button size="small" :loading="waiting" @click="query">{{ queried ? '重新查询' : '查邮件验证码' }}</el-button>
      <el-button size="small" text @click="openBinding">管理绑定</el-button>
    </template>
    <p v-if="waiting" class="mail-status" role="status">正在等待验证码</p>
    <p v-else-if="status" class="mail-status" role="status">{{ status }}</p>
    <el-dialog v-model="bindingOpen" append-to-body title="绑定收件邮箱" width="min(440px, 90vw)">
      <el-select v-model="selectedId" placeholder="请选择收件邮箱" style="width: 100%">
        <el-option-group v-for="group in mailboxGroups" :key="group.provider" :label="group.label">
          <el-option v-for="mailbox in group.mailboxes" :key="mailbox.id" :label="mailbox.address" :value="mailbox.id"
            :disabled="Boolean(mailbox.vaultId && mailbox.vaultId !== vaultId)">
            {{ mailbox.address }}
            <small v-if="mailbox.vaultId && mailbox.vaultId !== vaultId">
              已绑定{{ mailbox.boundAccount ? `至 ${mailbox.boundAccount}` : '其他卡片' }}
            </small>
          </el-option>
        </el-option-group>
      </el-select>
      <p v-if="!hasAvailableMailbox">请先在「邮箱设置」连接可用邮箱。</p>
      <p v-if="bindingError" role="alert">{{ bindingError }}</p>
      <template #footer>
        <el-button v-if="boundMailbox" :loading="saving" @click="save(null)">解除绑定</el-button>
        <el-button type="primary" :disabled="!selectedId" :loading="saving" @click="save(selectedId)">保存绑定</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
import { computed, onUnmounted, ref, watch } from 'vue'
import { ElMessage } from 'element-plus'
import { mailService } from './mailService'
import MailProviderBadge from './mailProviderBadge.vue'
import { groupMailboxes } from './mailProviders'

const props = defineProps({ vaultId: { type: String, required: true }, mailboxes: { type: Array, required: true } })
const emit = defineEmits(['binding-change'])
const boundMailbox = computed(() => props.mailboxes.find(mailbox => mailbox.vaultId === props.vaultId))
const mailboxGroups = computed(() => groupMailboxes(props.mailboxes))
const hasAvailableMailbox = computed(() => props.mailboxes.some(mailbox => !mailbox.vaultId || mailbox.vaultId === props.vaultId))
const bindingOpen = ref(false)
const selectedId = ref('')
const bindingError = ref('')
const saving = ref(false)
const result = ref(null)
const waiting = ref(false)
const queried = ref(false)
const status = ref('')
const queryErrors = {
  no_mail_rules: '请先在「邮箱设置」添加匹配规则',
  mailbox_not_bound: '请先绑定收件邮箱',
  mailbox_binding_changed: '邮箱绑定已更改，请刷新后重新查询',
  mailbox_query_credentials_failed: '无法读取已保存的邮箱授权，请检查邮箱设置',
  mailbox_query_connection_failed: '连接收件箱失败，请检查邮箱的 IMAP 设置和客户端授权',
  mailbox_query_read_failed: '已连接邮箱，但读取收件箱失败，请重试',
  no_session: '登录已失效，请重新登录后查询',
  token_expired: '登录已失效，请重新登录后查询',
  csrf_mismatch: '登录状态已更新，请刷新页面后重试',
}
const receiveTime = computed(() => result.value ? new Date(result.value.receivedAt).toLocaleString('zh-CN', {
  timeZone: 'Asia/Shanghai', hour12: false,
}) : '')
let queryRequest

function clearResult() {
  queryRequest?.abort()
  queryRequest = undefined
  waiting.value = false
  queried.value = false
  result.value = null
  status.value = ''
}
watch(() => boundMailbox.value?.id, clearResult)
onUnmounted(clearResult)

function openBinding() {
  selectedId.value = boundMailbox.value?.id || ''
  bindingError.value = ''
  bindingOpen.value = true
}

async function save(mailboxId) {
  if (saving.value) return
  saving.value = true
  bindingError.value = ''
  try {
    await mailService.bind(props.vaultId, mailboxId)
    clearResult()
    emit('binding-change', mailboxId)
    bindingOpen.value = false
  } catch {
    bindingError.value = '无法保存绑定，请检查邮箱是否已被其他卡片占用。'
  } finally {
    saving.value = false
  }
}

async function query() {
  if (waiting.value) return
  const controller = new AbortController()
  queryRequest = controller
  waiting.value = true
  queried.value = true
  result.value = null
  status.value = ''
  try {
    const response = await mailService.query(props.vaultId, controller.signal)
    if (queryRequest !== controller) return
    result.value = response.result
    if (!result.value) status.value = '暂未收到新验证码'
  } catch (error) {
    if (queryRequest !== controller) return
    status.value = queryErrors[error.message] ?? '查询失败，请重新查询'
  } finally {
    if (queryRequest === controller) {
      waiting.value = false
      queryRequest = undefined
    }
  }
}

async function copyCode() {
  try {
    await navigator.clipboard.writeText(result.value.code)
    ElMessage.success('已复制')
  } catch {
    ElMessage.error('复制失败')
  }
}
</script>

<style scoped>
.mail-code-card { margin-top: 12px; padding-top: 10px; border-top: 1px solid var(--el-border-color-lighter); }
.mail-code-label { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; margin: 0 0 6px; font-size: 13px; font-weight: 600; }
.mail-code {
  display: block;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--el-color-primary);
  font: 700 24px/1.2 ui-monospace, monospace;
  letter-spacing: .08em;
  cursor: pointer;
}
.mail-receive-time { margin: 3px 0 8px; color: var(--el-text-color-secondary); font-size: 12px; }
.mail-status { margin: 6px 0 0; color: var(--el-text-color-secondary); font-size: 12px; }
</style>
