import { ref, computed, watch } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import QRCode from 'qrcode'
import { useVaultStore } from '@/features/vault/store/vaultStore'
import { vaultService } from '@/features/vault/service/vaultService'
import { copyToClipboard } from '@/shared/utils/common'
import { i18n } from '@/locales'
import { useQueryClient } from '@tanstack/vue-query'

/**
 * 管理账号的增删改查与二维码展示等弹窗行为
 * @param {Function} fetchVault - 操作成功后用于刷新列表的回调
 * @param {import('vue').ShallowRef} vault - 当前账号列表（用于全选）
 * @param {import('vue').Ref} categoryStats - 现有分类统计（用于下拉选择）
 * @returns Composable state and actions
 */
export function useVaultActions(fetchVault, vault, categoryStats) {
    const vaultStore = useVaultStore()
    const queryClient = useQueryClient()
    const { t } = i18n.global

    // --- 批量操作 ---
    const selectedIds = ref([])
    const isBulkDeleting = ref(false)
    let deletePending = false

    // --- 编辑弹窗 ---
    const showEditDialog = ref(false)
    const isEditing = ref(false)
    const isLoadingAccountPassword = ref(false)
    const editVaultData = ref({ id: '', service: '', account: '', categories: [] })
    let originalAccountPassword

    watch(showEditDialog, (open) => {
        if (open) return
        editVaultData.value.accountPassword = undefined
        editVaultData.value.note = undefined
        editVaultData.value.originalNote = undefined
        originalAccountPassword = undefined
        isLoadingAccountPassword.value = false
    }, { flush: 'sync' })

    // --- 二维码弹窗 ---
    const showQrDialog = ref(false)
    const currentQrItem = ref(null)
    const showSecret = ref(false)
    const qrCodeUrl = ref('')

    const confirmDeletion = async (message, remove) => {
        if (deletePending) return
        deletePending = true
        const phrase = '确认删除'
        const options = { type: 'warning', cancelButtonText: t('common.cancel') }
        try {
            await ElMessageBox.confirm(message, t('common.delete'), {
                ...options, confirmButtonText: t('vault.delete_continue'),
            })
            const { value } = await ElMessageBox.prompt(t('vault.delete_type_phrase', { phrase }), t('common.delete'), {
                ...options,
                confirmButtonText: t('common.delete'),
                closeOnClickModal: false,
                inputValidator: input => input === phrase || t('vault.delete_phrase_mismatch', { phrase }),
            })
            await remove(value)
        } catch (e) {
            if (e !== 'cancel' && e !== 'close') console.error(e)
        } finally {
            deletePending = false
        }
    }

    const handleBulkDelete = () => {
        const ids = [...selectedIds.value]
        if (!ids.length) return
        return confirmDeletion(t('vault.delete_batch_confirm', { count: ids.length }), async confirmation => {
            isBulkDeleting.value = true
            try {
                await vaultService.batchDelete(ids, confirmation)
                ElMessage.success(t('vault.delete_batch_success', { count: ids.length }))
                selectedIds.value = selectedIds.value.filter(id => !ids.includes(id))
                vaultStore.markDirty()
                fetchVault()
            } finally {
                isBulkDeleting.value = false
            }
        })
    }

    const toggleSelection = (id) => {
        const idx = selectedIds.value.indexOf(id)
        if (idx > -1) {
            selectedIds.value.splice(idx, 1)
        } else {
            selectedIds.value.push(id)
        }
    }

    // Bug Fix: 全选已加载账号（直接访问 vault ref，无需跨 composable 传参）
    const selectAllLoaded = () => {
        if (vault?.value) {
            selectedIds.value = vault.value.map(acc => acc.id)
        }
    }

    // --- 复制 TOTP 代码 ---
    const copyCode = async (vaultItem) => {
        if (!vaultItem.currentCode || vaultItem.currentCode === '------') {
            return ElMessage.warning(t('vault.not_generated_yet'))
        }
        await copyToClipboard(vaultItem.currentCode, t('vault.copy_success'))
    }

    // --- 编辑账号 ---
    const openEditDialog = async (vaultItem) => {
        editVaultData.value = {
            id: vaultItem.id,
            service: vaultItem.service,
            account: vaultItem.account,
            membershipExpiresAt: vaultItem.membershipExpiresAt || '',
            categories: [...(vaultItem.categories ?? (vaultItem.category ? [vaultItem.category] : []))]
        }
        const editData = editVaultData.value
        editData.note = undefined
        originalAccountPassword = undefined
        isLoadingAccountPassword.value = true
        showEditDialog.value = true
        vaultService.getAccountNote(vaultItem.id).then(({ note }) => {
            if (showEditDialog.value && editVaultData.value === editData) {
                editData.note = note
                editData.originalNote = note
            }
        }).catch(() => {})
        try {
            const { accountPassword } = await vaultService.getAccountPassword(vaultItem.id)
            if (showEditDialog.value && editVaultData.value === editData) {
                originalAccountPassword = accountPassword ?? ''
                editData.accountPassword = originalAccountPassword
            }
        } catch {
            // The request utility displays the error. Existing data can still be edited.
        } finally {
            if (editVaultData.value === editData) isLoadingAccountPassword.value = false
        }
    }

    const submitEditVault = async () => {
        if (isEditing.value) return
        isEditing.value = true
        try {
            const { id, accountPassword, note, originalNote, ...updateData } = editVaultData.value
            if (note !== undefined && note !== originalNote) {
                const confirmed = await ElMessageBox.confirm(t('vault.confirm_note_change'), t('common.confirm'), {
                    confirmButtonText: t('common.confirm'),
                    cancelButtonText: t('common.cancel'),
                }).then(() => true, () => false)
                if (!confirmed) return
                updateData.note = note
            }
            if (accountPassword !== originalAccountPassword) updateData.accountPassword = accountPassword
            const res = await vaultService.updateAccount(id, updateData)
            if (res.success) {
                ElMessage.success(t('vault.update_success'))
                showEditDialog.value = false
                vaultStore.markDirty()
                fetchVault()
            }
        } catch (e) {
            // Error is shown by request utility or vaultError handler
        } finally {
            isEditing.value = false
        }
    }

    // --- 极致乐观重排序 (Optimistic Reorder) ---
    const performReorder = async (newItems, oldItems) => {
        const isChanged = newItems.some((item, index) => item.id !== oldItems[index]?.id)
        if (!isChanged) return

        // 1. 立即给反馈
        const successMsg = ElMessage.success({ 
            message: t('vault.sort_updated'), 
            duration: 1500, 
            customClass: 'message-success-blur'
        })

        // 2. 乐观更新 Vue Query 缓存，防止后台 refetch 时顺序跳回旧版
        queryClient.setQueriesData({ queryKey: ['vault'] }, (oldData) => {
            if (!oldData) return oldData
            // 将平铺后的 newItems 按原有的分页结构重新划分（简化处理：目前支持主列表全局排序）
            // 我们直接标记所有页面数据失效并立即同步
            return {
                ...oldData,
                pages: oldData.pages.map(page => ({
                    ...page,
                    vault: newItems.filter(item => page.vault.some(oi => oi.id === item.id))
                }))
            }
        })

        try {
            await vaultService.reorder(newItems.map(i => i.id))
            vaultStore.markDirty()
        } catch (e) {
            successMsg?.close()
            // Error already toasted by request.js interceptor
            // 失败回退：重推旧顺序到 UI
            vault.value = oldItems
            fetchVault() 
        }
    }

    // --- 删除单个账号 ---
    const deleteVault = (vaultItem) => {
        const account = vaultItem.account?.split(':').pop() || vaultItem.service
        return confirmDeletion(t('vault.delete_confirm', { service: account }), async confirmation => {
            await vaultService.deleteAccount(vaultItem.id, confirmation)
            selectedIds.value = selectedIds.value.filter(id => id !== vaultItem.id)
            ElMessage.success(t('vault.delete_success'))
            vaultStore.markDirty()
            fetchVault()
        })
    }

    // --- 二维码导出 ---
    const openQrDialog = async (vaultItem) => {
        currentQrItem.value = vaultItem
        showSecret.value = false
        showQrDialog.value = true

        // otpauth URI spec: algorithm 参数不带横线，即 SHA1/SHA256/SHA512
        const algorithm = (vaultItem.algorithm || 'SHA1').replace(/-/g, '').toUpperCase()
        const uri = `otpauth://totp/${encodeURIComponent(vaultItem.service)}:${encodeURIComponent(vaultItem.account)}?secret=${encodeURIComponent(vaultItem.secret)}&issuer=${encodeURIComponent(vaultItem.service)}&algorithm=${algorithm}&digits=${vaultItem.digits || 6}&period=${vaultItem.period || 30}`
        qrCodeUrl.value = await QRCode.toDataURL(uri, { width: 240, margin: 1 })
    }

    const copySecret = () => {
        if (currentQrItem.value) {
            copyToClipboard(currentQrItem.value.secret)
            ElMessage.success(t('vault.copy_success'))
        }
    }

    const copyOtpUrl = () => {
        if (currentQrItem.value) {
            const item = currentQrItem.value
            const algorithm = (item.algorithm || 'SHA1').replace(/-/g, '').toUpperCase()
            const uri = `otpauth://totp/${encodeURIComponent(item.service)}:${encodeURIComponent(item.account)}?secret=${encodeURIComponent(item.secret)}&issuer=${encodeURIComponent(item.service)}&algorithm=${algorithm}&digits=${item.digits || 6}&period=${item.period || 30}`
            copyToClipboard(uri)
            ElMessage.success(t('vault.copy_success'))
        }
    }

    const formatSecret = (secret) => {
        return (secret || '').match(/.{1,4}/g)?.join(' ') || secret
    }

    // --- 统一命令分发 ---
    const handleCommand = (cmd, vaultItem) => {
        if (cmd === 'edit') openEditDialog(vaultItem)
        else if (cmd === 'qr') openQrDialog(vaultItem)
        else if (cmd === 'delete') deleteVault(vaultItem)
    }

    return {
        selectedIds,
        isBulkDeleting,
        showEditDialog,
        isEditing,
        isLoadingAccountPassword,
        editVaultData,
        showQrDialog,
        currentQrItem,
        showSecret,
        qrCodeUrl,
        categoryOptions: computed(() => {
            return (categoryStats?.value || [])
                .filter(s => s.category && !s.automatic)
                .map(s => s.category)
        }),

        toggleSelection,
        selectAllLoaded,
        handleBulkDelete,
        copyCode,
        openEditDialog,
        submitEditVault,
        deleteVault,
        openQrDialog,
        copySecret,
        copyOtpUrl,
        formatSecret,
        handleCommand,
        performReorder
    }
}
