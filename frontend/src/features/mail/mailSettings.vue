<template>
  <section v-loading="busy">
    <h2>邮箱设置</h2>
    <p v-if="error" role="alert">{{ error }}</p>
    <el-card>
      <h3>已连接邮箱</h3>
      <section v-for="group in mailboxGroups" :key="group.provider" class="mailbox-group" :aria-label="group.label">
        <MailProviderBadge v-if="mailProviders[group.provider]" :provider="group.provider" />
        <strong v-else>{{ group.label }}</strong>
        <ul>
          <li v-for="mailbox in group.mailboxes" :key="mailbox.id" class="mailbox-row">
            <div>
              {{ mailbox.address }}
              <small v-if="mailbox.boundAccount">已绑定至 {{ mailbox.boundAccount }}</small>
            </div>
            <el-button v-if="mailProviders[mailbox.provider]" link type="primary"
              :disabled="busy" @click="editMailbox(mailbox)">更新授权码</el-button>
          </li>
        </ul>
      </section>
      <el-form label-position="top" @submit.prevent="connect">
        <el-form-item label="邮箱服务">
          <el-select v-model="mailboxForm.provider" :disabled="!!mailboxForm.id">
            <el-option label="QQ 邮箱" value="qq" />
            <el-option label="163 邮箱" value="163" />
          </el-select>
        </el-form-item>
        <el-form-item label="邮箱地址">
          <el-input v-model.trim="mailboxForm.address" type="email" autocomplete="off" :readonly="!!mailboxForm.id" />
        </el-form-item>
        <el-form-item label="客户端授权码">
          <el-input v-model="mailboxForm.appPassword" type="password" autocomplete="new-password" />
        </el-form-item>
        <el-button native-type="submit" type="primary" :loading="busy"
          :disabled="!mailboxForm.address || !mailboxForm.appPassword">
          {{ mailboxForm.id ? '保存授权码' : '连接邮箱' }}
        </el-button>
        <el-button v-if="mailboxForm.id" :disabled="busy" @click="resetMailbox">取消编辑</el-button>
      </el-form>
    </el-card>

    <el-card class="rule-section">
      <h3>全局邮件匹配规则</h3>
      <el-table :data="settings.rules">
        <el-table-column prop="name" label="名称" />
        <el-table-column prop="subjectKeyword" label="主题包含" />
        <el-table-column prop="senderAddress" label="发件地址" />
        <el-table-column label="操作">
          <template #default="{ row }">
            <el-button link type="primary" @click="Object.assign(ruleForm, row)">编辑</el-button>
            <el-button link type="danger" @click="deleteRule(row.id)">删除</el-button>
          </template>
        </el-table-column>
      </el-table>
      <el-form label-position="top" @submit.prevent="saveRule">
        <el-form-item label="名称"><el-input v-model.trim="ruleForm.name" maxlength="100" /></el-form-item>
        <el-form-item label="主题包含"><el-input v-model.trim="ruleForm.subjectKeyword" maxlength="200" /></el-form-item>
        <el-form-item label="发件地址（选填）">
          <el-input v-model.trim="ruleForm.senderAddress" type="email" maxlength="254" />
        </el-form-item>
        <el-button native-type="submit" type="primary" :loading="busy"
          :disabled="!ruleForm.name || !ruleForm.subjectKeyword">{{ ruleForm.id ? '保存修改' : '添加规则' }}</el-button>
        <el-button v-if="ruleForm.id" @click="resetRule">取消编辑</el-button>
      </el-form>
    </el-card>
  </section>
</template>

<script setup>
import { computed, onMounted, reactive, ref } from 'vue'
import { mailService } from './mailService'
import MailProviderBadge from './mailProviderBadge.vue'
import { groupMailboxes, mailProviders } from './mailProviders'

const settings = ref({ mailboxes: [], rules: [] })
const mailboxGroups = computed(() => groupMailboxes(settings.value.mailboxes))
const busy = ref(false)
const error = ref('')
const mailboxForm = reactive({ id: undefined, provider: 'qq', address: '', appPassword: '' })
const ruleForm = reactive({})

function editMailbox({ id, provider, address }) {
  Object.assign(mailboxForm, { id, provider, address, appPassword: '' })
}

function resetMailbox() {
  Object.assign(mailboxForm, { id: undefined, provider: 'qq', address: '', appPassword: '' })
}

function resetRule() {
  Object.assign(ruleForm, { id: undefined, name: '', subjectKeyword: '', senderAddress: '' })
}
resetRule()

async function update(action, fallback) {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try {
    await action()
    settings.value = await mailService.settings()
  } catch {
    error.value = fallback
  } finally {
    busy.value = false
  }
}

onMounted(() => update(() => undefined, '无法加载邮箱设置，请刷新后重试'))
const connect = () => update(async () => {
  await mailService.connect(mailboxForm)
  resetMailbox()
}, '连接邮箱失败，请检查邮箱地址、IMAP 设置和授权码')
const saveRule = () => update(async () => {
  await mailService.saveRule({ ...ruleForm, senderAddress: ruleForm.senderAddress || '' })
  resetRule()
}, '保存规则失败，请检查填写的内容')
const deleteRule = (id) => update(async () => {
  await mailService.deleteRule(id)
  if (id === ruleForm.id) resetRule()
}, '删除规则失败，请重试')
</script>

<style scoped>
.mailbox-group { margin-bottom: 12px; }
.mailbox-group ul { margin: 4px 0 0; padding: 0; list-style: none; }
.mailbox-row { display: flex; align-items: flex-start; justify-content: space-between; gap: 8px; padding: 6px 0; }
.mailbox-row > div { overflow-wrap: anywhere; }
.mailbox-row small { display: block; color: var(--el-text-color-secondary); }
.mailbox-row .el-button { flex-shrink: 0; }
.rule-section { margin-top: 16px; }
</style>
