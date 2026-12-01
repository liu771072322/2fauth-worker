<template>
  <el-input
    v-model="password"
    type="password"
    show-password
    autocomplete="new-password"
    :maxlength="1024"
    :placeholder="$t('vault.account_password_optional')"
    :disabled="disabled"
  >
    <template #append>
      <el-button
        native-type="button"
        :icon="CopyDocument"
        :title="$t('vault.copy_account_password')"
        :aria-label="$t('vault.copy_account_password')"
        :disabled="disabled || !password"
        @click="copyToClipboard(password)"
      />
    </template>
  </el-input>
</template>

<script setup>
import { CopyDocument } from '@element-plus/icons-vue'
import { copyToClipboard } from '@/shared/utils/common'

defineProps({ disabled: Boolean })
const password = defineModel(String)
</script>
