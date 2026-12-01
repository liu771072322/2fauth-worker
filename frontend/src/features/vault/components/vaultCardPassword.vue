<template>
  <div class="vault-card-password">
    <el-button
      class="vault-password-toggle"
      link
      :aria-label="$t(password === null ? 'vault.show_account_password' : 'vault.hide_account_password')"
      :aria-expanded="password !== null"
      :loading="revealing"
      @click.stop="togglePassword"
    >{{ password ?? '****' }}</el-button>
    <el-button
      class="vault-password-copy"
      type="primary"
      link
      :icon="CopyDocument"
      :title="$t('vault.copy_account_password')"
      :aria-label="$t('vault.copy_account_password')"
      :loading="copying"
      @click.stop="copyPassword"
    />
  </div>
</template>

<script setup>
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { ElMessage } from 'element-plus'
import { CopyDocument } from '@element-plus/icons-vue'
import { copyToClipboard } from '@/shared/utils/common'
import { vaultService } from '@/features/vault/service/vaultService'

const props = defineProps({ id: { type: String, required: true } })
const { t } = useI18n()
const password = ref(null)
const revealing = ref(false)
const copying = ref(false)

async function readPassword() {
  const { accountPassword } = await vaultService.getAccountPassword(props.id)
  if (!accountPassword) throw new Error('Missing account password')
  return accountPassword
}

async function togglePassword() {
  if (password.value !== null) {
    password.value = null
    return
  }
  revealing.value = true
  try {
    password.value = await readPassword()
  } catch {
    ElMessage.error(t('api_errors.account_password_unavailable'))
  } finally {
    revealing.value = false
  }
}

async function copyPassword() {
  copying.value = true
  try {
    if (password.value !== null) {
      await copyToClipboard(password.value)
    } else if (typeof ClipboardItem === 'function' && navigator.clipboard?.write) {
      // Start the clipboard write during the click so Safari retains user activation.
      const content = readPassword().then(value => new Blob([value], { type: 'text/plain' }))
      await Promise.all([content, navigator.clipboard.write([new ClipboardItem({ 'text/plain': content })])])
      ElMessage.success(t('common.copy_success'))
    } else {
      await copyToClipboard(await readPassword())
    }
  } catch {
    ElMessage.error(t('common.copy_fail'))
  } finally {
    copying.value = false
  }
}
</script>

<style scoped>
.vault-card-password {
  display: flex;
  align-items: flex-start;
  gap: 4px;
  margin: -10px 0 10px 24px;
}

.vault-password-toggle {
  min-width: 0;
  min-height: 28px;
  color: var(--el-text-color-secondary);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  text-align: left;
}

.vault-password-toggle :deep(span) {
  min-width: 0;
}

.vault-password-copy {
  flex: none;
  min-width: 28px;
  min-height: 28px;
  margin-left: 0;
}
</style>
