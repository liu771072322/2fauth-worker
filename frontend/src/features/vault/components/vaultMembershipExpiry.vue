<template>
  <div class="membership-expiry" :class="status">
    <span>{{ label }}</span>
    <time :datetime="`${expiresAt.replace(' ', 'T')}:00+08:00`">{{ expiresAt }}</time>
  </div>
</template>

<script setup>
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

const props = defineProps({ expiresAt: { type: String, required: true }, now: { type: Number, required: true } })
const { t } = useI18n()
const hour = 60 * 60 * 1000
const remaining = computed(() => Date.parse(`${props.expiresAt.replace(' ', 'T')}:00+08:00`) - props.now)
const status = computed(() => remaining.value <= 0 ? 'is-expired' : remaining.value <= 24 * hour ? 'is-expiring' : '')
const label = computed(() => {
  if (status.value === 'is-expired') return t('vault.membership_expired')
  if (status.value === 'is-expiring') {
    return remaining.value >= hour
      ? t('vault.membership_remaining_hours', { count: Math.ceil(remaining.value / hour) })
      : t('vault.membership_remaining_minutes', { count: Math.ceil(remaining.value / 60000) })
  }
  return t('vault.membership_expiry')
})
</script>

<style scoped>
.membership-expiry {
  display: flex;
  flex-wrap: wrap;
  gap: 2px 8px;
  margin: 8px 0 0 24px;
  font-size: 12px;
  color: var(--el-text-color-secondary);
}

.is-expiring { color: var(--el-color-warning-dark-2); }
.is-expired { color: var(--el-color-danger-dark-2); }
</style>
