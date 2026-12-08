// 异步任务管理 Composable
import { ref, computed } from 'vue'

/**
 * 异步任务状态管理
 */
export function useAsyncTask(options = {}) {
  const {
    onSuccess = null,
    onError = null,
    onFinally = null,
    immediate = false
  } = options

  const isLoading = ref(false)
  const isSuccess = ref(false)
  const isError = ref(false)
  const data = ref(null)
  const error = ref(null)

  const isIdle = computed(() => !isLoading.value && !isSuccess.value && !isError.value)

  /**
   * 执行异步任务
   */
  async function execute(fn, ...args) {
    isLoading.value = true
    isSuccess.value = false
    isError.value = false
    error.value = null

    try {
      const result = await fn(...args)
      data.value = result
      isSuccess.value = true

      if (onSuccess) {
        onSuccess(result)
      }

      return result
    } catch (err) {
      error.value = err
      isError.value = true

      if (onError) {
        onError(err)
      }

      throw err
    } finally {
      isLoading.value = false

      if (onFinally) {
        onFinally()
      }
    }
  }

  /**
   * 重置状态
   */
  function reset() {
    isLoading.value = false
    isSuccess.value = false
    isError.value = false
    data.value = null
    error.value = null
  }

  return {
    isLoading,
    isSuccess,
    isError,
    isIdle,
    data,
    error,
    execute,
    reset
  }
}

/**
 * 多个异步任务的并发管理
 */
export function useConcurrentTasks(options = {}) {
  const {
    maxConcurrency = 3,
    onTaskComplete = null,
    onAllComplete = null
  } = options

  const tasks = ref([])
  const activeTasks = ref(0)
  const completedTasks = ref(0)
  const failedTasks = ref(0)

  const isRunning = computed(() => activeTasks.value > 0)
  const progress = computed(() => {
    const total = tasks.value.length
    return total > 0 ? (completedTasks.value / total) * 100 : 0
  })

  /**
   * 添加任务
   */
  function addTask(fn, id = null) {
    const task = {
      id: id || `task_${Date.now()}_${Math.random()}`,
      fn,
      status: 'pending', // pending | running | completed | failed
      result: null,
      error: null
    }

    tasks.value.push(task)
    return task.id
  }

  /**
   * 执行任务队列
   */
  async function execute() {
    const pendingTasks = tasks.value.filter(t => t.status === 'pending')

    // 创建任务执行器
    const executeTask = async (task) => {
      task.status = 'running'
      activeTasks.value++

      try {
        const result = await task.fn()
        task.result = result
        task.status = 'completed'
        completedTasks.value++

        if (onTaskComplete) {
          onTaskComplete(task)
        }
      } catch (error) {
        task.error = error
        task.status = 'failed'
        failedTasks.value++

        if (onTaskComplete) {
          onTaskComplete(task)
        }
      } finally {
        activeTasks.value--
      }
    }

    // 控制并发数量
    const executeWithLimit = async () => {
      while (pendingTasks.length > 0) {
        // 等待有空闲槽位
        while (activeTasks.value >= maxConcurrency) {
          await new Promise(resolve => setTimeout(resolve, 100))
        }

        const task = pendingTasks.shift()
        if (task) {
          executeTask(task)
        }
      }

      // 等待所有任务完成
      while (activeTasks.value > 0) {
        await new Promise(resolve => setTimeout(resolve, 100))
      }

      if (onAllComplete) {
        onAllComplete({
          total: tasks.value.length,
          completed: completedTasks.value,
          failed: failedTasks.value
        })
      }
    }

    await executeWithLimit()
  }

  /**
   * 重置
   */
  function reset() {
    tasks.value = []
    activeTasks.value = 0
    completedTasks.value = 0
    failedTasks.value = 0
  }

  return {
    tasks,
    activeTasks,
    completedTasks,
    failedTasks,
    isRunning,
    progress,
    addTask,
    execute,
    reset
  }
}
