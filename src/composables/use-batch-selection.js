// 批量选择管理
import { ref, computed } from 'vue'

/**
 * 批量选择 Composable
 * 用于管理列表项的批量选择状态
 */
export function useBatchSelection(items, options = {}) {
  const {
    getItemId = (item) => item.id,
    isItemSelectable = () => true
  } = options

  const selectedIds = ref(new Set())
  const lastSelectedIndex = ref(-1)

  const selectedItems = computed(() => {
    if (!items.value) return []
    return items.value.filter(item => selectedIds.value.has(getItemId(item)))
  })

  const selectedCount = computed(() => selectedIds.value.size)

  const allSelected = computed(() => {
    if (!items.value || items.value.length === 0) return false
    const selectableItems = items.value.filter(isItemSelectable)
    return selectableItems.length > 0 &&
      selectableItems.every(item => selectedIds.value.has(getItemId(item)))
  })

  const someSelected = computed(() => {
    return selectedIds.value.size > 0 && !allSelected.value
  })

  /**
   * 切换单个项目的选中状态
   */
  function toggle(item, index, event) {
    const id = getItemId(item)

    if (!isItemSelectable(item)) return

    // Shift 多选
    if (event?.shiftKey && lastSelectedIndex.value !== -1 && items.value) {
      const start = Math.min(lastSelectedIndex.value, index)
      const end = Math.max(lastSelectedIndex.value, index)

      for (let i = start; i <= end; i++) {
        const currentItem = items.value[i]
        if (isItemSelectable(currentItem)) {
          selectedIds.value.add(getItemId(currentItem))
        }
      }
    }
    // Ctrl/Meta 多选或普通单选
    else {
      if (selectedIds.value.has(id)) {
        selectedIds.value.delete(id)
      } else {
        selectedIds.value.add(id)
      }
    }

    lastSelectedIndex.value = index
  }

  /**
   * 选中指定项目
   */
  function select(item) {
    const id = getItemId(item)
    if (isItemSelectable(item)) {
      selectedIds.value.add(id)
    }
  }

  /**
   * 取消选中指定项目
   */
  function deselect(item) {
    const id = getItemId(item)
    selectedIds.value.delete(id)
  }

  /**
   * 全选
   */
  function selectAll() {
    if (!items.value) return

    items.value.forEach(item => {
      if (isItemSelectable(item)) {
        selectedIds.value.add(getItemId(item))
      }
    })
  }

  /**
   * 取消全选
   */
  function deselectAll() {
    selectedIds.value.clear()
    lastSelectedIndex.value = -1
  }

  /**
   * 反选
   */
  function invertSelection() {
    if (!items.value) return

    const newSelection = new Set()

    items.value.forEach(item => {
      const id = getItemId(item)
      if (isItemSelectable(item) && !selectedIds.value.has(id)) {
        newSelection.add(id)
      }
    })

    selectedIds.value = newSelection
  }

  /**
   * 检查项目是否被选中
   */
  function isSelected(item) {
    return selectedIds.value.has(getItemId(item))
  }

  /**
   * 选中指定范围
   */
  function selectRange(startIndex, endIndex) {
    if (!items.value) return

    const start = Math.min(startIndex, endIndex)
    const end = Math.max(startIndex, endIndex)

    for (let i = start; i <= end; i++) {
      if (i >= 0 && i < items.value.length) {
        const item = items.value[i]
        if (isItemSelectable(item)) {
          selectedIds.value.add(getItemId(item))
        }
      }
    }
  }

  /**
   * 通过 ID 数组设置选中项
   */
  function setSelectedIds(ids) {
    selectedIds.value = new Set(ids)
  }

  /**
   * 获取选中项的 ID 数组
   */
  function getSelectedIds() {
    return Array.from(selectedIds.value)
  }

  return {
    selectedIds,
    selectedItems,
    selectedCount,
    allSelected,
    someSelected,
    toggle,
    select,
    deselect,
    selectAll,
    deselectAll,
    invertSelection,
    isSelected,
    selectRange,
    setSelectedIds,
    getSelectedIds
  }
}

/**
 * 批量操作工具栏 Composable
 */
export function useBatchActions(selection, actions) {
  const isExecuting = ref(false)
  const currentAction = ref(null)

  async function execute(actionKey, ...args) {
    const action = actions[actionKey]
    if (!action || isExecuting.value) return

    if (selection.selectedCount.value === 0) {
      return
    }

    isExecuting.value = true
    currentAction.value = actionKey

    try {
      await action(selection.selectedItems.value, ...args)
      return true
    } catch (error) {
      console.error(`[Batch Action Error] ${actionKey}:`, error)
      throw error
    } finally {
      isExecuting.value = false
      currentAction.value = null
    }
  }

  function canExecute(actionKey) {
    return !isExecuting.value && selection.selectedCount.value > 0
  }

  return {
    isExecuting,
    currentAction,
    execute,
    canExecute
  }
}
