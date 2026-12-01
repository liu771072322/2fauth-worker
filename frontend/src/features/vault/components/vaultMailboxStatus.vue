<template>
  <div class="mailbox-status">
    <div class="mailbox-status-row">
      <el-tag :type="tagType" size="small">{{ $t(`mailbox.${status}`) }}</el-tag>
      <el-button v-if="canCheck" size="small" text type="primary" :loading="busy" @click.stop="$emit('check')">
        {{ $t('mailbox.check') }}
      </el-button>
    </div>
    <div v-if="status === 'received' && mailbox?.receivedAt">{{ $t('mailbox.received_at', { time: formatTime(mailbox.receivedAt) }) }}</div>
    <div v-if="status !== 'reverify' && mailbox?.checkedAt">{{ $t('mailbox.checked_at', { time: formatTime(mailbox.checkedAt) }) }}</div>
  </div>
</template>

<script setup>
import { computed } from 'vue'
import { mailboxAddress } from '@/features/vault/composables/useVaultMailboxes'

const props = defineProps({ account: String, mailbox: Object, busy: Boolean })
defineEmits(['check'])

const status = computed(() => {
  if (!props.mailbox) return 'unbound'
  return props.mailbox.address === mailboxAddress(props.account) ? props.mailbox.status : 'reverify'
})
const canCheck = computed(() => ['unchecked', 'empty', 'received', 'unavailable'].includes(status.value))
const tagType = computed(() => {
  if (status.value === 'received') return 'success'
  if (['auth_failed', 'unavailable', 'reverify'].includes(status.value)) return 'warning'
  return 'info'
})
const formatter = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
})
const formatTime = (timestamp) => formatter.format(timestamp)
</script>

<style scoped>
.mailbox-status {
  display: grid;
  gap: 4px;
  padding-top: 8px;
  font-size: 12px;
  color: var(--el-text-color-secondary);
}

.mailbox-status-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px;
}
</style>
