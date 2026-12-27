<template>
  <div class="vault-list-wrapper min-h-400">
    <div class="vault-content">
      <!-- 固定的操作栏与分类筛选 -->
      <el-affix :offset="layoutStore.isMobile ? 61 : 61" @change="(val) => isToolbarFixed = val">
        <div class="affix-container" :class="{ 'is-affixed': isToolbarFixed }">
          <div class="vault-list-toolbar mb-10 flex gap-15 flex-items-center flex-between flex-wrap">
            <div class="flex flex-items-center gap-10 flex-1">
              <el-input 
                v-model="searchQuery" 
                :placeholder="$t('common.search_placeholder')" 
                clearable 
                class="max-w-400"
              >
                <template #prefix>
                  <el-icon v-if="isFetching && searchQuery" class="is-loading"><Loading /></el-icon>
                  <el-icon v-else><Search /></el-icon>
                </template>
              </el-input>
              <el-select v-model="sortBy" :aria-label="$t('vault.sort_label')" style="width: 148px; flex-shrink: 0">
                <el-option v-for="key in sortOptions" :key="key" :value="key" :label="$t('vault.sort.' + key)" />
              </el-select>
            </div>
            
            <div class="batch-actions flex flex-items-center gap-10">
              <template v-if="selectedIds.length > 0">
                <span class="batch-text">{{ $t('common.selected_items', { count: selectedIds.length }) }}</span>
                <el-button plain @click="emit('share', [...selectedIds])">批量分享</el-button>
                <el-button plain @click="openCategoryAssignment">{{ $t('vault.assign_categories') }}</el-button>
                <el-button type="danger" plain @click="handleBulkDelete" :loading="isBulkDeleting">
                  <el-icon><Delete /></el-icon> {{ $t('common.delete') }}
                </el-button>
                <el-button @click="selectedIds = []" plain>{{ $t('common.cancel') }}</el-button>
              </template>
              <el-button v-else @click="selectAllLoaded" plain>{{ $t('common.select_all_loaded') }}</el-button>
            </div>
          </div>

          <!-- 分类筛选 Chips -->
          <div class="category-filter-container" v-if="!isInitializing">
            <div class="category-chips">
              <div
                class="category-tag"
                :class="{ 
                  'is-active': selectedCategory === '',
                  'is-loading': isFetching && selectedCategory === '' && !isFetchingNextPage
                }"
                @click="selectedCategory = ''"
              >
                {{ $t('common.all') }}
                <span class="tag-count">({{ absoluteTotalItems }})</span>
                <!-- 独立加载轨道，避免截断文字 -->
                <div v-if="isFetching && selectedCategory === '' && !isFetchingNextPage" class="tag-loading-track">
                  <div class="tag-loading-bar"></div>
                </div>
              </div>
              <div
                v-for="stat in categoryStats"
                :key="stat.id"
                class="category-tag"
                :class="{ 
                  'is-active': selectedCategory === stat.id,
                  'expiry-filter': stat.id === EXPIRING,
                  'is-loading': isFetching && selectedCategory === stat.id && !isFetchingNextPage
                }"
                @click="selectedCategory = stat.id"
              >
                {{ stat.category || $t('common.uncategorized') }}
                <span class="tag-count">({{ stat.count }})</span>
                <div v-if="isFetching && selectedCategory === stat.id && !isFetchingNextPage" class="tag-loading-track">
                  <div class="tag-loading-bar"></div>
                </div>
              </div>
            </div>
            <el-button size="small" class="category-manager-button" @click="showCategoryManager = true">
              {{ $t('vault.manage_categories') }}
            </el-button>
          </div>
        </div>
      </el-affix>
      <p v-if="selectedCategory === EXPIRING" class="expiry-hint">{{ $t('vault.expiring_hint') }}</p>

      <!-- 1. 加载中 (仅在真正没有任何数据或初始化时显示大加载态) -->
      <div v-if="isInitializing || (isLoading && vault.length === 0)" class="flex-column flex-center min-h-400 text-secondary">
        <el-icon class="is-loading mb-20 text-primary" :size="48"><Loading /></el-icon>
        <p class="text-16 ls-1">{{ $t('common.loading_data') }}</p>
      </div>

      <!-- 2. 完全空状态 -->
      <div v-else-if="!isLoading && !isFetching && vault.length === 0 && !searchQuery" class="empty-state">
        <el-empty :description="$t('common.empty_vault')">
          <el-button type="primary" @click="$emit('switch-tab', 'add-vault-scan')">{{ $t('common.go_add_vault') }}</el-button>
        </el-empty>
      </div>

      <!-- 3. 主列表 -->
      <div v-else
        class="list-container min-h-200" 
        v-infinite-scroll="handleLoadMore"
        :infinite-scroll-disabled="isLoadMoreDisabled"
        :infinite-scroll-distance="100"
      >
        <transition-group 
          name="vault-list" 
          tag="div" 
          class="el-row"
          style="margin-left: -10px; margin-right: -10px; display: flex; flex-wrap: wrap;"
          ref="listContainerRef"
        >
          <el-col 
            v-for="vaultItem in vault" 
            :key="vaultItem.id"
            v-bind="colProps"
            class="mb-20 vault-item-col"
            :data-id="vaultItem.id"
          >
            <el-card 
              class="vault-card" 
              :class="{ 
                'is-selected': selectedIds.includes(vaultItem.id), 
                'is-dragging': draggedId === vaultItem.id,
                'is-pressing': isPressing === vaultItem.id
              }"
              shadow="hover"
              @mousedown="handleMouseDown($event, vaultItem.id)"
              @touchstart.passive="handleTouchStart($event, vaultItem.id)"
            >
              <div class="card-header">
                <div class="account-heading">
                  <el-checkbox :model-value="selectedIds.includes(vaultItem.id)" @change="toggleSelection(vaultItem.id)" @click.stop />
                  <h3 class="account-title">
                    <button v-if="getAccountLabel(vaultItem.account)" type="button" class="account-copy"
                      :aria-label="`${$t('common.copy')}: ${getAccountLabel(vaultItem.account)}`"
                      @click.stop="copyToClipboard(getAccountLabel(vaultItem.account))" @mousedown.stop @touchstart.stop>
                      {{ getAccountLabel(vaultItem.account) }}
                    </button>
                    <span v-else>—</span>
                  </h3>
                  <div v-if="cardCategories(vaultItem).length" class="account-categories">
                    <el-tag v-for="name in cardCategories(vaultItem)" :key="name" size="small" effect="light"
                      :type="name === EXPIRING ? 'warning' : 'primary'" class="account-category" :title="name">{{ name }}</el-tag>
                  </div>
                </div>
                
                <el-dropdown trigger="click" @command="(cmd) => cmd === 'share' ? emit('share', [vaultItem.id]) : handleCommand(cmd, vaultItem)">
                  <el-icon class="more-icon" @click.stop><MoreFilled /></el-icon>
                  <template #dropdown>
                    <el-dropdown-menu>
                      <el-dropdown-item command="qr">
                        <el-icon><Picture /></el-icon> {{ $t('common.export_account') }}
                      </el-dropdown-item>
                      <el-dropdown-item command="share">分享卡片</el-dropdown-item>
                      <el-dropdown-item command="edit">
                        <el-icon><Edit /></el-icon> {{ $t('common.edit') }}
                      </el-dropdown-item>
                      <el-dropdown-item command="delete" class="text-danger">
                        <el-icon><Delete /></el-icon> {{ $t('common.delete') }}
                      </el-dropdown-item>
                    </el-dropdown-menu>
                  </template>
                </el-dropdown>
              </div>

              <VaultCardPassword
                v-if="vaultItem.hasAccountPassword"
                :key="vaultItem.updatedAt"
                :id="vaultItem.id"
              />

              <h4 class="authenticator-label">{{ $t('vault.authenticator_label') }}</h4>
              <div class="code-display-area" @click.stop="copyCode(vaultItem)">
                <div class="code-left">
                  <div class="current-code" :data-digits="vaultItem.digits">{{ vaultItem.currentCode || '------' }}</div>
                  <button v-if="vaultItem.nextCode" type="button" class="next-code" :data-digits="vaultItem.digits"
                    :aria-label="$t('vault.copy_next_code')" :title="$t('vault.copy_next_code')"
                    @mousedown.stop
                    @click.stop="copyToClipboard(vaultItem.nextCode, $t('vault.next_code_copied'))">
                    {{ vaultItem.nextCode }}
                  </button>
                </div>
                <div class="code-right" v-if="vaultItem.currentCode !== '------'">
                  <el-progress 
                    type="circle" 
                    :percentage="vaultItem.percentage || 0" 
                    :width="30" 
                    :stroke-width="3" 
                    :color="vaultItem.color || '#67C23A'"
                  >
                    <template #default>
                      <span class="timer-text">{{ vaultItem.remaining }}</span>
                    </template>
                  </el-progress>
                </div>
                <div v-else class="code-right">
                  <el-icon class="is-loading"><Loading /></el-icon>
                </div>
              </div>
              <VaultMembershipExpiry v-if="vaultItem.membershipExpiresAt" :expires-at="vaultItem.membershipExpiresAt" :now="now" />
              <MailCodeCard v-if="mailboxes" :vault-id="vaultItem.id" :mailboxes="mailboxes"
                @binding-change="(mailboxId) => updateMailBinding(vaultItem, mailboxId)" />
            </el-card>
          </el-col>
        </transition-group>

        <!-- 极致镜像 Teleport 浮层 (同样对齐样式) -->
        <teleport to="body">
          <div 
            v-if="draggedId && draggedItem" 
            class="drag-floating-card"
            :style="floatingStyle"
          >
            <el-card class="vault-card" shadow="always">
              <div class="card-header">
                <div class="account-heading">
                  <el-checkbox :model-value="false" disabled />
                  <h3 class="account-title">{{ getAccountLabel(draggedItem.account) || '—' }}</h3>
                  <div v-if="cardCategories(draggedItem).length" class="account-categories">
                    <el-tag v-for="name in cardCategories(draggedItem)" :key="name" size="small" effect="light"
                      :type="name === EXPIRING ? 'warning' : 'primary'" class="account-category">{{ name }}</el-tag>
                  </div>
                </div>
                <el-icon class="more-icon"><MoreFilled /></el-icon>
              </div>
              <h4 class="authenticator-label">{{ $t('vault.authenticator_label') }}</h4>
              <div class="code-display-area">
                <div class="code-left">
                  <div class="current-code" :data-digits="draggedItem.digits">{{ draggedItem.currentCode }}</div>
                </div>
                <div class="code-right">
                  <el-progress type="circle" :percentage="draggedItem.percentage" :width="30" :stroke-width="3" :color="draggedItem.color">
                    <template #default>
                      <span class="timer-text">{{ draggedItem.remaining }}</span>
                    </template>
                  </el-progress>
                </div>
              </div>
            </el-card>
          </div>
        </teleport>

        <div v-if="isFetchingNextPage" class="text-center p-20 text-secondary">
          <el-icon class="is-loading"><Loading /></el-icon> {{ $t('common.loading_more') }}
        </div>
        <div v-if="!hasNextPage && vault.length > 0" class="text-center p-20 text-secondary text-12">
          {{ $t('common.no_more_accounts') }}
        </div>
        <el-empty v-if="!isLoading && vault.length === 0 && searchQuery" :description="$t('common.no_matching_accounts')" />
      </div>
    </div>

    <!-- 业务 Dialogs (保持原有逻辑) -->
    <VaultCategoryManager v-model="showCategoryManager" :categories="managedCategories" :refresh="refreshCategories" />
    <el-dialog v-model="showCategoryAssignment" :title="$t('vault.assign_categories')" width="min(92vw, 400px)">
      <p>{{ $t('vault.assign_categories_hint') }}</p>
      <VaultCategoryPicker v-model="categoriesToAdd" :options="categoryOptions" placement="top-start" />
      <template #footer>
        <el-button @click="showCategoryAssignment = false">{{ $t('common.cancel') }}</el-button>
        <el-button type="primary" :disabled="!categoriesToAdd.length" :loading="assigningCategories"
          @click="assignCategories">{{ $t('common.save') }}</el-button>
      </template>
    </el-dialog>
    <el-dialog v-model="showEditDialog" :title="$t('common.edit_account')" :width="layoutStore.isMobile ? '90%' : '400px'" destroy-on-close>
      <el-form :model="editVaultData" label-position="top">
        <el-form-item :label="$t('vault.email_address')">
          <el-input v-model="editVaultData.account" inputmode="email" />
        </el-form-item>
        <el-form-item :label="$t('vault.account_password_optional')">
          <VaultPasswordField v-model="editVaultData.accountPassword" :disabled="isLoadingAccountPassword" />
        </el-form-item>
        <el-form-item :label="$t('vault.membership_expiry_optional')">
          <el-input v-model="editVaultData.membershipExpiresAt" placeholder="2026-12-02 10:10" clearable />
        </el-form-item>
        <el-form-item :label="$t('vault.note_optional')">
          <el-input v-model="editVaultData.note" type="textarea" :rows="2" maxlength="500"
            :disabled="editVaultData.originalNote === undefined" />
        </el-form-item>
        <el-form-item :label="$t('common.category_optional')">
          <VaultCategoryPicker v-model="editVaultData.categories" :options="categoryOptions" placement="top-start" />
        </el-form-item>
      </el-form>
      <template #footer>
        <span class="dialog-footer">
          <el-button @click="showEditDialog = false">{{ $t('common.cancel') }}</el-button>
          <el-button type="primary" :loading="isEditing" @click="submitEditVault">{{ $t('common.save') }}</el-button>
        </span>
      </template>
    </el-dialog>

    <el-dialog v-model="showQrDialog" :title="$t('common.export_account')" :width="layoutStore.isMobile ? '90%' : '350px'" center align-center destroy-on-close @closed="showSecret = false">
      <div class="qr-container" v-if="currentQrItem">
        <div class="qr-info">
          <h3 class="qr-service">{{ currentQrItem.service }}</h3>
          <p class="qr-account">{{ currentQrItem.account }}</p>
        </div>
        <div class="qr-image-wrapper">
          <img :src="qrCodeUrl" class="qr-code-img" />
        </div>
        <p class="qr-tip">{{ $t('vault.export_qr_tip') }}</p>
        <div class="secret-section">
          <div class="secret-box">
            <div class="secret-text">{{ showSecret ? formatSecret(currentQrItem.secret) : '•••• •••• •••• ••••' }}</div>
            <div class="secret-actions">
              <el-icon class="action-icon" @click="showSecret = !showSecret"><View v-if="!showSecret" /><Hide v-else /></el-icon>
              <el-icon class="action-icon" @click="copySecret"><CopyDocument /></el-icon>
            </div>
          </div>
        </div>
        <div class="uri-link-wrapper">
          <el-button link type="info" size="small" @click="copyOtpUrl">{{ $t('vault.copy_otp_url') }}</el-button>
        </div>
      </div>
    </el-dialog>
  </div>
</template>

<script setup>
/**
 * 核心金库列表组件 (Vault List Root Component)
 * 
 * 架构说明 (Architecture Notes):
 * 1. 离线优先与秒开 (Offline-First Initialization): 
 *    IndexedDB 缓存和网络并行读取。若缓存先到，可先展示历史数据；查询数据应用后，舍弃迟到的缓存。
 * 2. 消除瀑布流计算 (Heavy Compute Deferment): 
 *    将获取到缓存后极其冗长的 Hash 计算任务 `updateVaultStatus()` 通过 `setTimeout(..., 0)`
 *    推至浏览器的后续事件队列中，彻底让出 JavaScript 渲染主线程，保障金库大列表在手机端冷启动不白屏、不阻塞。
 * 3. 循环依赖解构 (Dependency Inversion): 
 *    鉴于获取数据的 `useVaultList` 和执行计算的 `useTotpTimer` 各自闭环又存在先后依赖，此处以
 *    `afterLoadRef` 作媒介进行延迟绑定：
 *    `useVaultList` (接收 `afterLoadRef`) -> `useTotpTimer` 实例生成 -> 绑定回调 ->
 *    下一次 Vue Query 拉回新数据时，直接调用绑定的 `updateVaultStatus` 进行后台预运算。
 */
import { ref, onMounted, onUnmounted, computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { MoreFilled, Edit, Delete, Picture, View, Hide, CopyDocument, Loading, Search } from '@element-plus/icons-vue'
import { ElMessage } from 'element-plus'
import MailCodeCard from '@/features/mail/mailCodeCard.vue'
import { mailService } from '@/features/mail/mailService'
import VaultCategoryManager from './vaultCategoryManager.vue'
import VaultCategoryPicker from './vaultCategoryPicker.vue'

// Stores & Composables
import { useLayoutStore } from '@/shared/stores/layoutStore'
import { useVaultStore } from '@/features/vault/store/vaultStore'
import { useVaultList } from '@/features/vault/composables/useVaultList'
import { useTotpTimer } from '@/features/vault/composables/useTotpTimer'
import { useVaultActions } from '@/features/vault/composables/useVaultActions'
import { vaultService } from '@/features/vault/service/vaultService'
import { copyToClipboard } from '@/shared/utils/common'
import VaultPasswordField from '@/features/vault/components/vaultPasswordField.vue'
import VaultCardPassword from '@/features/vault/components/vaultCardPassword.vue'
import { EXPIRING, membershipStatus } from '../membership'
import VaultMembershipExpiry from '@/features/vault/components/vaultMembershipExpiry.vue'

const emit = defineEmits(['switch-tab','share'])
const { t } = useI18n()
const mailboxes = ref(null)

async function loadMailboxes() {
  try {
    mailboxes.value = (await mailService.settings()).mailboxes
  } catch {
    // A refresh failure should keep the last successful bindings visible.
  }
}
onMounted(() => {
  loadMailboxes()
  window.addEventListener('focus', loadMailboxes)
})
onUnmounted(() => window.removeEventListener('focus', loadMailboxes))

function updateMailBinding(item, mailboxId) {
  mailboxes.value = mailboxes.value.map(mailbox => {
    if (mailbox.id === mailboxId) return { ...mailbox, vaultId: item.id, boundAccount: item.account }
    if (mailbox.vaultId === item.id) return { ...mailbox, vaultId: null, boundAccount: null }
    return mailbox
  })
  fetchVault()
}
const layoutStore = useLayoutStore()
const vaultStore = useVaultStore()
const now = ref(Date.now())
let clock
const getAccountLabel = (account) => account?.split(':').pop() || ''
function cardCategories(item) {
  const labels = item.categories ?? (item.category ? [item.category] : [])
  const { paid, expiring } = membershipStatus(item.membershipExpiresAt, now.value)
  return [paid ? '已充值' : '未充值', ...(expiring ? [EXPIRING] : []),
    ...labels.filter(label => !['已充值', '未充值', EXPIRING].includes(label))]
}

// --- 基础数据逻辑 ---
const afterLoadRef = ref(null)
const {
  vault, hasAppliedQueryData, searchQuery, selectedCategory, sortBy, sortOptions, isPlaceholderData, isLoading, isFetching, isFetchingNextPage,
  hasNextPage, totalItems, absoluteTotalItems, categoryStats, localCategoryStats, fetchVault, handleLoadMore, refetch, isLoadMoreDisabled
} = useVaultList(afterLoadRef)

const { updateVaultStatus } = useTotpTimer(vault, afterLoadRef)
const {
  selectedIds, isBulkDeleting, toggleSelection, selectAllLoaded, handleBulkDelete,
  showEditDialog, editVaultData, isEditing, isLoadingAccountPassword, handleCommand, submitEditVault,
  showQrDialog, currentQrItem, qrCodeUrl, showSecret, formatSecret, copyCode, copySecret, copyOtpUrl,
  categoryOptions, performReorder
} = useVaultActions(fetchVault, vault, categoryStats)

const showCategoryManager = ref(false)
const showCategoryAssignment = ref(false)
const assigningCategories = ref(false)
const categoriesToAdd = ref([])
const managedCategories = computed(() => categoryStats.value.filter(item => item.category))

async function refreshCategories() {
  vaultStore.markDirty()
  await fetchVault()
  if (selectedCategory.value && !categoryStats.value.some(item => item.id === selectedCategory.value)) {
    selectedCategory.value = ''
  }
}

function openCategoryAssignment() {
  categoriesToAdd.value = []
  showCategoryAssignment.value = true
}

async function assignCategories() {
  if (assigningCategories.value || !categoriesToAdd.value.length) return
  assigningCategories.value = true
  try {
    await vaultService.assignCategories(selectedIds.value, categoriesToAdd.value)
    selectedIds.value = []
    showCategoryAssignment.value = false
    await refreshCategories()
  } catch {
    // The request utility shows API errors.
  } finally {
    assigningCategories.value = false
  }
}

// --- 精准响应式布局 ---
const isToolbarFixed = ref(false)

const colProps = {
  xs: 24,
  sm: 12,
  md: 8,
  lg: 6
}

// --- 物理感拖拽引擎 ---
const draggedId = ref(null)
const draggedItem = computed(() => vault.value.find(i => i.id === draggedId.value))

const floatingPos = ref({ x: 0, y: 0 })
const floatingSize = ref({ w: 0 })
const isPressing = ref(null) // 用于长按视觉反馈
let dragOffset = { x: 0, y: 0 }
let isDragging = false
let scrollRafId = null
let currentScrollSpeed = 0
let scrollAcceleration = 1
let lastMousePos = { x: 0, y: 0 }

const floatingStyle = computed(() => ({
    left: `${floatingPos.value.x}px`,
    top: `${floatingPos.value.y}px`,
    width: `${floatingSize.value.w}px`
}))

// 记录初始索引，用于失败回滚
let originalVault = []

// 抽离精准查找目标位置的逻辑，以便滚动时也能调用
const checkReorder = (x, y) => {
    const target = document.elementFromPoint(x, y)
    const targetCol = target?.closest('.vault-item-col')
    
    if (targetCol) {
        const targetId = targetCol.getAttribute('data-id')
        if (targetId && targetId !== draggedId.value) {
            const list = [...vault.value]
            const fromIdx = list.findIndex(i => i.id === draggedId.value)
            const toIdx = list.findIndex(i => i.id === targetId)
            
            if (fromIdx !== -1 && toIdx !== -1) {
                // 只有当位置真正改变时才更新
                const [item] = list.splice(fromIdx, 1)
                list.splice(toIdx, 0, item)
                vault.value = list
            }
        }
    }
}

const onDragStart = (x, y, id, targetEl) => {
    draggedId.value = id
    isDragging = true
    lastMousePos = { x, y }
    originalVault = [...vault.value]
    
    const rect = targetEl.getBoundingClientRect()
    dragOffset = {
        x: x - rect.left,
        y: y - rect.top
    }
    floatingSize.value.w = rect.width
    floatingPos.value = { x: rect.left, y: rect.top }
    
    // 只有在真正开始拖拽时才触发振动，减少 Intervention 警告
    if (layoutStore.isMobile && ('vibrate' in navigator)) {
        try { navigator.vibrate([20]) } catch(e) {}
    }
    
    // 仅移动端锁死 overflow，防止下拉刷新等冲突
    if (layoutStore.isMobile) {
        document.body.style.overflow = 'hidden'
    }

    // 强力清除并禁止文本选择，防止移动端出现蓝色选中块或搜索放大镜
    window.getSelection()?.removeAllRanges()
    document.body.style.userSelect = 'none'
    document.body.style.webkitUserSelect = 'none'
}

const onDragMove = (x, y) => {
    if (!isDragging) return
    lastMousePos = { x, y }
    
    floatingPos.value = {
        x: x - dragOffset.x,
        y: y - dragOffset.y
    }
    
    // 动态边缘滚动（基础速度计算）
    const threshold = 80 // 缩小阈值，让操作更精准
    if (y < threshold) {
        // 向上滚动：距离顶部越近，速度越快
        const baseSpeed = Math.max(-25, Math.floor((y - threshold) / 2.5))
        startAutoScroll(baseSpeed)
    } else if (y > window.innerHeight - threshold) {
        // 向下滚动：距离底部越近，速度越快
        const baseSpeed = Math.min(25, Math.floor((y - (window.innerHeight - threshold)) / 2.5))
        startAutoScroll(baseSpeed)
    } else {
        stopAutoScroll()
    }
    
    checkReorder(x, y)
}

const onDragEnd = () => {
    if (!isDragging) return
    stopAutoScroll()
    performReorder([...vault.value], originalVault)
    isDragging = false
    draggedId.value = null
    document.body.style.overflow = ''
    document.body.style.userSelect = ''
    document.body.style.webkitUserSelect = ''
}

const handleMouseDown = (e, id) => {
    if (sortBy.value !== 'manual' || isPlaceholderData.value) return
    // 排除特定交互区域
    if (e.target.closest('.el-checkbox, .el-dropdown, .el-button, .more-icon')) return
    
    // 基础防误触：区分“点击”与“拖拽”
    const startX = e.clientX
    const startY = e.clientY
    const targetEl = e.currentTarget
    let moved = false
    
    const onMove = (moveEv) => {
        if (!moved) {
            const dist = Math.sqrt(Math.pow(moveEv.clientX - startX, 2) + Math.pow(moveEv.clientY - startY, 2))
            if (dist > 5) {
                moved = true
                onDragStart(startX, startY, id, targetEl)
            }
        }
        if (moved) onDragMove(moveEv.clientX, moveEv.clientY)
    }
    
    const onEnd = () => {
        if (moved) onDragEnd()
        window.removeEventListener('mousemove', onMove)
        window.removeEventListener('mouseup', onEnd)
    }
    
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onEnd)
}

const handleTouchStart = (e, id) => {
    if (sortBy.value !== 'manual' || isPlaceholderData.value) return
    // 彻底排除交互区域，确保点击验证码/按钮 100% 优先
    if (e.target.closest('.el-checkbox, .el-dropdown, .el-button, .more-icon, .code-display-area')) return
    
    const touch = e.touches[0]
    const targetEl = e.currentTarget
    
    // 立即显示按压态反馈
    isPressing.value = id
    
    const timer = setTimeout(() => {
        isPressing.value = null
        onDragStart(touch.clientX, touch.clientY, id, targetEl)
        
        const onTMove = (moveEv) => {
            // 关键：阻止移动端原生滚动与下拉刷新干扰
            if (moveEv.cancelable) moveEv.preventDefault()
            const mT = moveEv.touches[0]
            onDragMove(mT.clientX, mT.clientY)
        }
        const onTEnd = () => {
            onDragEnd()
            window.removeEventListener('touchmove', onTMove)
            window.removeEventListener('touchend', onTEnd)
        }
        window.addEventListener('touchmove', onTMove, { passive: false })
        window.addEventListener('touchend', onTEnd)
    }, 200) // 稍微增加到 200ms 使按压态更明显
    
    const cancel = () => {
        clearTimeout(timer)
        isPressing.value = null
    }
    targetEl.addEventListener('touchend', cancel, { once: true })
    targetEl.addEventListener('touchmove', cancel, { once: true })
    targetEl.addEventListener('touchcancel', cancel, { once: true })
}

const startAutoScroll = (speed) => {
    currentScrollSpeed = speed
    if (scrollRafId) return
    
    scrollAcceleration = 1
    const step = () => {
        if (!isDragging) {
            return stopAutoScroll()
        }
        
        const actualMove = currentScrollSpeed * scrollAcceleration
        
        // 核心修复：根据布局确定滚动容器
        // PC端 (lg): 滚动发生在 .main-content
        // 移动端 (sm): 滚动发生在 document.documentElement
        let scrollContainer = document.documentElement
        if (!layoutStore.isMobile) {
            const mainContent = document.querySelector('.main-content')
            if (mainContent) scrollContainer = mainContent
        }
        
        const oldTop = scrollContainer.scrollTop
        scrollContainer.scrollTop += actualMove
        const newTop = scrollContainer.scrollTop
        
        // 如果容器没动，尝试切换到另一个容器（兜底逻辑）
        if (Math.abs(newTop - oldTop) < 0.1 && actualMove !== 0) {
            const fallbackContainer = scrollContainer === document.documentElement 
                ? document.querySelector('.main-content') 
                : document.documentElement
            
            if (fallbackContainer) {
                fallbackContainer.scrollTop += actualMove
            }
        }
        
        if (scrollAcceleration < 4) {
            scrollAcceleration += 0.03
        }
        
        checkReorder(lastMousePos.x, lastMousePos.y)
        scrollRafId = requestAnimationFrame(step)
    }
    scrollRafId = requestAnimationFrame(step)
}

const stopAutoScroll = () => {
    if (scrollRafId) {
        cancelAnimationFrame(scrollRafId)
        scrollRafId = null
        scrollAcceleration = 1
        currentScrollSpeed = 0
    }
}


const handleUnlocked = async () => {
    try {
        if (vaultStore.isDirty) {
            fetchVault()
            return
        }
        const vaultData = await vaultStore.getData()
        if (vaultData && !hasAppliedQueryData.value) {
            if (vaultData.vault) {
                vault.value = vaultData.vault
                setTimeout(() => updateVaultStatus(), 0)
            }
            // 同步恢复分类缓存，确保“秒开”且分类不消失
            if (vaultData.categoryStats) {
                localCategoryStats.value = vaultData.categoryStats
            }
        }
    } catch {
        // Let the network query populate the list when the local cache cannot be opened.
    } finally {
        isReadingCache.value = false
    }
}

const isReadingCache = ref(true)
const isInitializing = computed(() => isReadingCache.value && !hasAppliedQueryData.value)
defineExpose({ fetchVault })
onMounted(() => {
  clock = setInterval(() => { now.value = Date.now() }, 1000)
  handleUnlocked()
})
onUnmounted(() => clearInterval(clock))
</script>

<style scoped>
.expiry-hint { font-size: 13px; margin: 0 0 14px; color: var(--el-text-color-regular); }
.category-tag.expiry-filter.is-active {
  background: var(--el-color-warning-light-9) !important;
  border: 1px solid var(--el-color-warning) !important;
}
.category-tag.expiry-filter.is-active, .category-tag.expiry-filter.is-active .tag-count {
  color: var(--el-color-warning-dark-2) !important;
}
.account-heading:has(.el-tag--warning) { flex-wrap: wrap; }
.account-heading:has(.el-tag--warning) .account-title { flex: 1; }
.account-heading:has(.el-tag--warning) .account-categories {
  flex-basis: calc(100% - 22px);
  max-width: calc(100% - 22px);
  margin-left: 22px;
}
.account-heading {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: 1;
  min-width: 0;
  margin-right: 10px;
}

.account-title {
  color: var(--el-text-color-primary);
  font-size: 16px;
  min-width: 0;
  margin: 0;
  overflow-wrap: anywhere;
}

.account-copy {
  background: none;
  border: 0;
  padding: 0;
  font: inherit;
  color: var(--el-color-primary);
  text-align: left;
  text-decoration: underline;
  text-underline-offset: 2px;
  overflow-wrap: anywhere;
  cursor: pointer;
}

.category-manager-button {
  margin: 4px 0;
}

.account-categories {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  flex: 0 0 auto;
  max-width: min(40%, 120px);
}

.account-category {
  max-width: 100%;
}

.account-category :deep(.el-tag__content) {
  overflow: hidden;
  text-overflow: ellipsis;
}

.authenticator-label {
  margin: 4px 0 4px 24px;
  font-size: 13px;
  font-weight: 600;
}

.code-display-area {
  margin-top: 0;
  padding-top: 0;
  gap: 6px;
}

.code-left {
  flex-wrap: wrap;
  row-gap: 3px;
}

.next-code {
  padding: 2px 0;
  border: 0;
  background: none;
  cursor: pointer;
}
</style>
