<template>
  <div class="membership-expiry" :class="{ 'is-expired': !status.paid }">
    <span>{{ $t(status.paid ? 'vault.membership_expiry' : 'vault.membership_expired') }}</span>
    <time :datetime="`${expiresAt.replace(' ', 'T')}:00+08:00`">{{ expiresAt }}</time>
    <span v-if="status.expiring" class="remaining" :class="{ urgent: status.urgent }">
      <el-icon><Clock /></el-icon>{{ countdown }}
    </span>
  </div>
</template>

<script setup>
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { Clock } from '@element-plus/icons-vue'
import { HOUR, membershipStatus } from '../membership'

const props = defineProps({ expiresAt: { type: String, required: true }, now: { type: Number, required: true } })
const { t } = useI18n()
const status = computed(() => membershipStatus(props.expiresAt, props.now))
const countdown = computed(() => {
  const { remaining } = status.value
  const totalHours = Math.floor(remaining / HOUR)
  if (!totalHours) return t('vault.membership_remaining_minutes', { count: Math.ceil(remaining / 60000) })
  const days = Math.floor(totalHours / 24)
  const hours = totalHours % 24
  if (!days) return t('vault.membership_remaining_hours', { count: hours })
  return t(hours ? 'vault.membership_remaining_days_hours' : 'vault.membership_remaining_days', { days, hours })
})
</script>

<style scoped>
.membership-expiry {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 8px;
  margin: 8px 0 0 24px;
  font-size: 12px;
  color: var(--el-text-color-secondary);
}
.remaining {
  flex-basis: 100%;
  display: flex;
  align-items: center;
  gap: 5px;
  font-size: 13px;
  font-weight: 600;
  color: var(--el-color-warning-dark-2);
}
.urgent, .is-expired { color: var(--el-color-danger); }
</style>
