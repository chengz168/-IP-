// 拖拽排序 Composable
import { ref, onMounted, onUnmounted } from 'vue'

/**
 * 拖拽排序功能
 */
export function useDraggable(items, options = {}) {
  const {
    handle = null, // 拖拽手柄选择器
    disabled = ref(false),
    onDragStart = null,
    onDragEnd = null,
    onReorder = null
  } = options

  const draggingIndex = ref(null)
  const dragOverIndex = ref(null)

  /**
   * 开始拖拽
   */
  function handleDragStart(event, index) {
    if (disabled.value) {
      event.preventDefault()
      return
    }

    // 检查是否从拖拽手柄开始
    if (handle) {
      const handleElement = event.target.closest(handle)
      if (!handleElement) {
        event.preventDefault()
        return
      }
    }

    draggingIndex.value = index
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData('text/html', event.target.innerHTML)

    // 添加拖拽样式
    event.target.classList.add('dragging')

    if (onDragStart) {
      onDragStart(index, items.value[index])
    }
  }

  /**
   * 拖拽经过
   */
  function handleDragOver(event, index) {
    if (disabled.value || draggingIndex.value === null) return

    event.preventDefault()
    event.dataTransfer.dropEffect = 'move'

    if (index !== draggingIndex.value) {
      dragOverIndex.value = index
    }
  }

  /**
   * 进入目标
   */
  function handleDragEnter(event, index) {
    if (disabled.value || draggingIndex.value === null) return

    event.target.classList.add('drag-over')
  }

  /**
   * 离开目标
   */
  function handleDragLeave(event) {
    event.target.classList.remove('drag-over')
  }

  /**
   * 放置
   */
  function handleDrop(event, index) {
    if (disabled.value || draggingIndex.value === null) return

    event.preventDefault()
    event.stopPropagation()

    // 移除样式
    event.target.classList.remove('drag-over')

    // 执行排序
    if (draggingIndex.value !== index) {
      const newItems = [...items.value]
      const draggedItem = newItems[draggingIndex.value]

      // 移除拖拽项
      newItems.splice(draggingIndex.value, 1)

      // 插入新位置
      newItems.splice(index, 0, draggedItem)

      items.value = newItems

      if (onReorder) {
        onReorder(newItems, draggingIndex.value, index)
      }
    }

    draggingIndex.value = null
    dragOverIndex.value = null
  }

  /**
   * 结束拖拽
   */
  function handleDragEnd(event) {
    // 移除样式
    event.target.classList.remove('dragging')

    const index = draggingIndex.value

    draggingIndex.value = null
    dragOverIndex.value = null

    if (onDragEnd && index !== null) {
      onDragEnd(index)
    }
  }

  /**
   * 获取拖拽属性
   */
  function getDraggableProps(index) {
    return {
      draggable: !disabled.value,
      onDragstart: (e) => handleDragStart(e, index),
      onDragover: (e) => handleDragOver(e, index),
      onDragenter: (e) => handleDragEnter(e, index),
      onDragleave: handleDragLeave,
      onDrop: (e) => handleDrop(e, index),
      onDragend: handleDragEnd
    }
  }

  return {
    draggingIndex,
    dragOverIndex,
    getDraggableProps,
    handleDragStart,
    handleDragOver,
    handleDragEnter,
    handleDragLeave,
    handleDrop,
    handleDragEnd
  }
}

/**
 * 触摸拖拽支持
 */
export function useTouchDraggable(items, options = {}) {
  const {
    disabled = ref(false),
    onReorder = null
  } = options

  const dragState = ref({
    isDragging: false,
    dragIndex: null,
    touchStartY: 0,
    currentY: 0,
    offsetY: 0
  })

  /**
   * 触摸开始
   */
  function handleTouchStart(event, index) {
    if (disabled.value) return

    const touch = event.touches[0]
    dragState.value = {
      isDragging: true,
      dragIndex: index,
      touchStartY: touch.clientY,
      currentY: touch.clientY,
      offsetY: 0
    }

    event.target.classList.add('dragging')
  }

  /**
   * 触摸移动
   */
  function handleTouchMove(event) {
    if (!dragState.value.isDragging) return

    event.preventDefault()

    const touch = event.touches[0]
    const offsetY = touch.clientY - dragState.value.touchStartY

    dragState.value.currentY = touch.clientY
    dragState.value.offsetY = offsetY

    // 计算目标索引
    const itemHeight = 60 // 假设每项高度为 60px，实际应该动态计算
    const moveDistance = Math.round(offsetY / itemHeight)
    const newIndex = Math.max(
      0,
      Math.min(items.value.length - 1, dragState.value.dragIndex + moveDistance)
    )

    // 执行交换
    if (newIndex !== dragState.value.dragIndex) {
      const newItems = [...items.value]
      const draggedItem = newItems[dragState.value.dragIndex]

      newItems.splice(dragState.value.dragIndex, 1)
      newItems.splice(newIndex, 0, draggedItem)

      items.value = newItems
      dragState.value.dragIndex = newIndex
      dragState.value.touchStartY = touch.clientY
      dragState.value.offsetY = 0
    }
  }

  /**
   * 触摸结束
   */
  function handleTouchEnd(event) {
    if (!dragState.value.isDragging) return

    event.target.classList.remove('dragging')

    if (onReorder) {
      onReorder(items.value)
    }

    dragState.value = {
      isDragging: false,
      dragIndex: null,
      touchStartY: 0,
      currentY: 0,
      offsetY: 0
    }
  }

  /**
   * 获取触摸拖拽属性
   */
  function getTouchDraggableProps(index) {
    return {
      onTouchstart: (e) => handleTouchStart(e, index),
      onTouchmove: handleTouchMove,
      onTouchend: handleTouchEnd,
      onTouchcancel: handleTouchEnd
    }
  }

  return {
    dragState,
    getTouchDraggableProps
  }
}
