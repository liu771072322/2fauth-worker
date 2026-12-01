import { onMounted, onUnmounted, ref } from 'vue'
import { ElMessage } from 'element-plus'
import { useI18n } from 'vue-i18n'
import { vaultService } from '@/features/vault/service/vaultService'

export const mailboxAddress = (account) => (account || '').trim().toLowerCase()
export const supportsMailbox = (account) => /^[a-z0-9_+.%'-]{1,64}@(qq\.com|163\.com)$/.test(mailboxAddress(account))

export function useVaultMailboxes() {
    const { t, te } = useI18n()
    const mailboxes = ref(new Map())
    const mailboxBusy = ref(new Set())
    let version = 0
    let timer
    let refreshing = false

    async function refreshMailboxes() {
        if (document.hidden || refreshing || mailboxBusy.value.size) return
        const requestedVersion = version
        refreshing = true
        try {
            const { mailboxes: rows } = await vaultService.getMailboxes()
            if (requestedVersion === version) mailboxes.value = new Map(rows.map(row => [row.id, row]))
        } catch {
            // A later refresh can recover the shared state after a network interruption.
        } finally {
            refreshing = false
        }
    }

    async function updateMailbox(id, request) {
        if (mailboxBusy.value.has(id)) return
        mailboxBusy.value.add(id)
        version++
        try {
            const { mailbox } = await request()
            if (mailbox) mailboxes.value.set(id, mailbox)
            else mailboxes.value.delete(id)
        } catch (error) {
            const key = `api_errors.${error.message}`
            ElMessage.error(te(key) ? t(key) : t('mailbox.request_failed'))
        } finally {
            mailboxBusy.value.delete(id)
            refreshMailboxes()
        }
    }

    onMounted(() => {
        refreshMailboxes()
        timer = setInterval(refreshMailboxes, 30_000)
        document.addEventListener('visibilitychange', refreshMailboxes)
    })
    onUnmounted(() => {
        clearInterval(timer)
        document.removeEventListener('visibilitychange', refreshMailboxes)
        version++
    })

    return {
        mailboxes,
        mailboxBusy,
        refreshMailboxes,
        bindMailbox: (id, address, authorization) => updateMailbox(id, () => vaultService.bindMailbox(id, address, authorization)),
        checkMailbox: (id) => updateMailbox(id, () => vaultService.checkMailbox(id)),
        unbindMailbox: (id) => updateMailbox(id, () => vaultService.unbindMailbox(id)),
    }
}
