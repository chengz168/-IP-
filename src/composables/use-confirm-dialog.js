// 确认对话框 Composable
import { ref } from 'vue'

const isOpen = ref(false)
const dialogConfig = ref({
  title: '',
  message: '',
  confirmText: '确认',
  cancelText: '取消',
  variant: 'default', // default | danger | warning
  icon: null
})

let resolvePromise = null
let rejectPromise = null

/**
 * 确认对话框 Composable
 */
export function useConfirmDialog() {
  /**
   * 显示确认对话框
   */
  function confirm(options) {
    if (typeof options === 'string') {
      options = { message: options }
    }

    dialogConfig.value = {
      title: options.title || '确认操作',
      message: options.message || '确定要执行此操作吗？',
      confirmText: options.confirmText || '确认',
      cancelText: options.cancelText || '取消',
      variant: options.variant || 'default',
      icon: options.icon || null
    }

    isOpen.value = true

    return new Promise((resolve, reject) => {
      resolvePromise = resolve
      rejectPromise = reject
    })
  }

  /**
   * 确认删除对话框
   */
  function confirmDelete(itemName = '此项', options = {}) {
    return confirm({
      title: options.title || '确认删除',
      message: options.message || `确定要删除${itemName}吗？此操作无法撤销。`,
      confirmText: options.confirmText || '删除',
      cancelText: options.cancelText || '取消',
      variant: 'danger',
      icon: 'Trash2',
      ...options
    })
  }

  /**
   * 确认批量删除
   */
  function confirmBatchDelete(count, options = {}) {
    return confirm({
      title: options.title || '确认批量删除',
      message: options.message || `确定要删除选中的 ${count} 项吗？此操作无法撤销。`,
      confirmText: options.confirmText || `删除 ${count} 项`,
      cancelText: options.cancelText || '取消',
      variant: 'danger',
      icon: 'Trash2',
      ...options
    })
  }

  /**
   * 确认丢弃更改
   */
  function confirmDiscard(options = {}) {
    return confirm({
      title: options.title || '丢弃更改',
      message: options.message || '您有未保存的更改，确定要丢弃吗？',
      confirmText: options.confirmText || '丢弃',
      cancelText: options.cancelText || '取消',
      variant: 'warning',
      icon: 'AlertTriangle',
      ...options
    })
  }

  /**
   * 警告对话框
   */
  function warn(options) {
    if (typeof options === 'string') {
      options = { message: options }
    }

    return confirm({
      title: options.title || '警告',
      message: options.message,
      confirmText: options.confirmText || '我知道了',
      cancelText: options.cancelText || '取消',
      variant: 'warning',
      icon: 'AlertTriangle',
      ...options
    })
  }

  /**
   * 确认操作
   */
  function handleConfirm() {
    isOpen.value = false
    if (resolvePromise) {
      resolvePromise(true)
      resolvePromise = null
      rejectPromise = null
    }
  }

  /**
   * 取消操作
   */
  function handleCancel() {
    isOpen.value = false
    if (rejectPromise) {
      rejectPromise(false)
      resolvePromise = null
      rejectPromise = null
    }
  }

  return {
    isOpen,
    dialogConfig,
    confirm,
    confirmDelete,
    confirmBatchDelete,
    confirmDiscard,
    warn,
    handleConfirm,
    handleCancel
  }
}

// 单例实例，全局共享
let globalConfirmDialog = null

export function useGlobalConfirmDialog() {
  if (!globalConfirmDialog) {
    globalConfirmDialog = useConfirmDialog()
  }
  return globalConfirmDialog
}
