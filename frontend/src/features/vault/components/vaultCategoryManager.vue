<template>
  <el-dialog v-model="open" :title="$t('vault.manage_categories')" width="min(92vw, 500px)">
    <form class="category-create" @submit.prevent="saveNew">
      <el-input v-model.trim="name" maxlength="30" :aria-label="$t('vault.category_name')"
        :placeholder="$t('vault.category_name')" />
      <el-button native-type="submit" type="primary" :disabled="!name || busy">{{ $t('vault.create_category') }}</el-button>
    </form>
    <el-empty v-if="!categories.length" :description="$t('vault.no_categories')" />
    <ul v-else class="category-rows">
      <li v-for="item in categories" :key="item.category" class="category-row">
        <span>{{ item.category }} <small>({{ item.count }})</small></span>
        <small v-if="item.automatic">{{ $t('vault.automatic_category') }}</small>
        <div v-else>
          <el-button link type="primary" :disabled="busy" @click="rename(item)">{{ $t('vault.rename_category') }}</el-button>
          <el-button link type="danger" :disabled="busy" @click="remove(item)">{{ $t('common.delete') }}</el-button>
        </div>
      </li>
    </ul>
  </el-dialog>
</template>

<script setup>
import { ref } from 'vue'
import { ElMessageBox } from 'element-plus'
import { useI18n } from 'vue-i18n'
import { vaultService } from '@/features/vault/service/vaultService'

const props = defineProps({ categories: { type: Array, required: true }, refresh: { type: Function, required: true } })
const open = defineModel({ type: Boolean })
const { t } = useI18n()
const name = ref('')
const busy = ref(false)

async function change(action) {
  if (busy.value) return
  busy.value = true
  try {
    await action()
    await props.refresh()
  } catch {
    // The request utility shows API errors.
  } finally {
    busy.value = false
  }
}

function saveNew() {
  if (!name.value) return
  return change(async () => {
    await vaultService.createCategory(name.value)
    name.value = ''
  })
}

async function rename(item) {
  const result = await ElMessageBox.prompt(t('vault.category_name'), t('vault.rename_category'), {
    inputValue: item.category,
    inputValidator: value => Boolean(value?.trim()) && value.trim().length <= 30 || t('api_errors.invalid_vault_category'),
    confirmButtonText: t('common.save'),
    cancelButtonText: t('common.cancel'),
  }).catch(() => null)
  if (result && result.value.trim() !== item.category) {
    await change(() => vaultService.updateCategory(item.category, result.value.trim()))
  }
}

async function remove(item) {
  const confirmed = await ElMessageBox.confirm(t('vault.delete_category_prompt', { name: item.category, count: item.count }),
    t('common.delete'), { type: 'warning', confirmButtonText: t('common.delete'), cancelButtonText: t('common.cancel') })
    .then(() => true, () => false)
  if (confirmed) await change(() => vaultService.updateCategory(item.category, null))
}
</script>

<style scoped>
.category-create, .category-row { display: flex; align-items: center; gap: 12px; }
.category-rows { list-style: none; margin: 12px 0 0; padding: 0; }
.category-row { justify-content: space-between; border-bottom: 1px solid var(--el-border-color-lighter); padding: 10px 0; }
.category-row > span { overflow-wrap: anywhere; }
.category-row > div { flex-shrink: 0; }
.category-row small { color: var(--el-text-color-secondary); }
</style>
