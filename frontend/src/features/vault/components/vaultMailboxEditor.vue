<template>
  <el-form-item :label="$t('mailbox.settings')">
    <p class="mailbox-editor-hint">{{ $t('mailbox.editor_address', { address }) }}</p>
    <p v-if="changed" class="mailbox-editor-hint">{{ $t('mailbox.save_account_first') }}</p>
    <template v-else-if="supported">
      <el-input
        v-model="authorization"
        type="password"
        autocomplete="new-password"
        :maxlength="128"
        :aria-label="$t('mailbox.authorization')"
        :placeholder="$t('mailbox.authorization')"
        :disabled="busy"
        @keydown.enter.prevent="bind"
      />
    </template>
    <div class="mailbox-editor-actions">
      <el-button v-if="!changed && supported" size="small" :disabled="!authorization.trim() || busy" @click="bind">
        {{ $t('mailbox.bind') }}
      </el-button>
      <el-button v-if="mailbox" size="small" text type="danger" :disabled="busy" @click="$emit('unbind')">
        {{ $t('mailbox.unbind') }}
      </el-button>
      <span v-if="busy" role="status">{{ $t('mailbox.checking') }}</span>
      <span v-else-if="mailbox && !changed" role="status">{{ $t(`mailbox.${mailbox.status}`) }}</span>
    </div>
  </el-form-item>
</template>

<script setup>
import { computed, ref, watch } from 'vue'
import { mailboxAddress, supportsMailbox } from '@/features/vault/composables/useVaultMailboxes'

const props = defineProps({ savedAccount: String, editedAccount: String, mailbox: Object, busy: Boolean })
const emit = defineEmits(['bind', 'unbind'])
const authorization = ref('')
const address = computed(() => mailboxAddress(props.editedAccount))
const changed = computed(() => address.value !== mailboxAddress(props.savedAccount))
const supported = computed(() => supportsMailbox(address.value))

watch(address, () => { authorization.value = '' })

function bind() {
  if (!authorization.value.trim() || changed.value || !supported.value || props.busy) return
  emit('bind', address.value, authorization.value.trim())
  authorization.value = ''
}
</script>

<style scoped>
.mailbox-editor-hint {
  margin: 0 0 6px;
  color: var(--el-text-color-secondary);
  overflow-wrap: anywhere;
}

.mailbox-editor-actions {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
  width: 100%;
  align-items: center;
  margin-top: 6px;
}
</style>
