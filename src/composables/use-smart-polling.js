// 智能轮询系统
import { ref, onUnmounted } from 'vue'

/**
 * 自适应轮询 Composable
 *
 * @param {Function} callback - 轮询回调函数，返回 true 表示有变化
 * @param {Object} options - 配置选项
 */
export function useSmartPolling(callback, options = {}) {
  const {
    baseInterval = 2000,        // 基础轮询间隔（毫秒）
    maxInterval = 30000,         // 最大轮询间隔
    minInterval = 1000,          // 最小轮询间隔
    backoffMultiplier = 1.5,     // 退避系数
    idleThreshold = 3,           // 连续空闲次数阈值
    errorBackoff = 5000,         // 错误后的等待时间
    shouldPoll = () => true,     // 是否应该轮询的条件
    onError = null               // 错误回调
  } = options

  const isPolling = ref(false)
  const currentInterval = ref(baseInterval)
  const consecutiveIdleCount = ref(0)
  const errorCount = ref(0)

  let timer = null
  let isDestroyed = false

  /**
   * 执行一次轮询
   */
  async function poll() {
    if (isDestroyed || !shouldPoll()) {
      currentInterval.value = baseInterval
      consecutiveIdleCount.value = 0
      schedule()
      return
    }

    isPolling.value = true

    try {
      const hasChanges = await callback()

      // 重置错误计数
      errorCount.value = 0

      if (hasChanges) {
        // 有变化，恢复到基础间隔
        currentInterval.value = baseInterval
        consecutiveIdleCount.value = 0
      } else {
        // 无变化，增加空闲计数
        consecutiveIdleCount.value++

        // 达到空闲阈值后，逐渐增加轮询间隔
        if (consecutiveIdleCount.value >= idleThreshold) {
          currentInterval.value = Math.min(
            currentInterval.value * backoffMultiplier,
            maxInterval
          )
        }
      }
    } catch (error) {
      console.error('[Polling Error]', error)

      errorCount.value++

      // 错误后增加等待时间
      currentInterval.value = Math.min(
        errorBackoff * errorCount.value,
        maxInterval
      )

      if (onError) {
        onError(error)
      }
    } finally {
      isPolling.value = false
      schedule()
    }
  }

  /**
   * 安排下一次轮询
   */
  function schedule() {
    if (isDestroyed) return

    clearTimeout(timer)
    timer = setTimeout(poll, currentInterval.value)
  }

  /**
   * 启动轮询
   */
  function start() {
    if (isPolling.value || isDestroyed) return

    currentInterval.value = baseInterval
    consecutiveIdleCount.value = 0
    errorCount.value = 0
    schedule()
  }

  /**
   * 停止轮询
   */
  function stop() {
    clearTimeout(timer)
    isPolling.value = false
  }

  /**
   * 重置轮询状态
   */
  function reset() {
    stop()
    currentInterval.value = baseInterval
    consecutiveIdleCount.value = 0
    errorCount.value = 0
  }

  /**
   * 立即执行一次轮询
   */
  async function pollNow() {
    clearTimeout(timer)
    await poll()
  }

  /**
   * 设置轮询间隔
   */
  function setInterval(interval) {
    currentInterval.value = Math.max(minInterval, Math.min(interval, maxInterval))
  }

  // 组件卸载时清理
  onUnmounted(() => {
    isDestroyed = true
    stop()
  })

  return {
    isPolling,
    currentInterval,
    consecutiveIdleCount,
    start,
    stop,
    reset,
    pollNow,
    setInterval
  }
}

/**
 * 条件轮询 Composable
 * 只在满足特定条件时轮询
 */
export function useConditionalPolling(callback, conditions, options = {}) {
  const shouldPoll = () => {
    return conditions.every(condition => {
      if (typeof condition === 'function') {
        return condition()
      }
      return Boolean(condition.value)
    })
  }

  return useSmartPolling(callback, {
    ...options,
    shouldPoll
  })
}

/**
 * 聚焦时轮询 Composable
 * 只在窗口/标签页聚焦时轮询
 */
export function useFocusPolling(callback, options = {}) {
  const isFocused = ref(document.hasFocus())

  function handleFocusChange() {
    isFocused.value = document.hasFocus()
  }

  window.addEventListener('focus', handleFocusChange)
  window.addEventListener('blur', handleFocusChange)

  onUnmounted(() => {
    window.removeEventListener('focus', handleFocusChange)
    window.removeEventListener('blur', handleFocusChange)
  })

  return useSmartPolling(callback, {
    ...options,
    shouldPoll: () => isFocused.value && (options.shouldPoll ? options.shouldPoll() : true)
  })
}

/**
 * 批量轮询管理器
 */
export class PollingManager {
  constructor() {
    this.pollers = new Map()
  }

  /**
   * 注册轮询任务
   */
  register(id, callback, options) {
    if (this.pollers.has(id)) {
      console.warn(`[PollingManager] Poller ${id} already exists`)
      return
    }

    const poller = {
      callback,
      options,
      timer: null,
      currentInterval: options.baseInterval || 2000,
      isRunning: false
    }

    this.pollers.set(id, poller)
  }

  /**
   * 启动指定轮询
   */
  start(id) {
    const poller = this.pollers.get(id)
    if (!poller || poller.isRunning) return

    poller.isRunning = true
    this._schedule(id)
  }

  /**
   * 停止指定轮询
   */
  stop(id) {
    const poller = this.pollers.get(id)
    if (!poller) return

    clearTimeout(poller.timer)
    poller.isRunning = false
  }

  /**
   * 启动所有轮询
   */
  startAll() {
    for (const id of this.pollers.keys()) {
      this.start(id)
    }
  }

  /**
   * 停止所有轮询
   */
  stopAll() {
    for (const id of this.pollers.keys()) {
      this.stop(id)
    }
  }

  /**
   * 移除轮询任务
   */
  unregister(id) {
    this.stop(id)
    this.pollers.delete(id)
  }

  /**
   * 安排轮询
   */
  async _schedule(id) {
    const poller = this.pollers.get(id)
    if (!poller || !poller.isRunning) return

    try {
      await poller.callback()
    } catch (error) {
      console.error(`[PollingManager] Error in poller ${id}:`, error)
    }

    if (poller.isRunning) {
      poller.timer = setTimeout(() => this._schedule(id), poller.currentInterval)
    }
  }

  /**
   * 清理所有轮询
   */
  destroy() {
    this.stopAll()
    this.pollers.clear()
  }
}
