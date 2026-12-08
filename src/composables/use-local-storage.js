// 本地存储 Composable
import { ref, watch } from 'vue'

/**
 * 本地存储
 */
export function useLocalStorage(key, defaultValue, options = {}) {
  const {
    serializer = JSON,
    onError = (error) => console.error('LocalStorage Error:', error)
  } = options

  /**
   * 读取存储值
   */
  function read() {
    try {
      const item = window.localStorage.getItem(key)
      return item ? serializer.parse(item) : defaultValue
    } catch (error) {
      onError(error)
      return defaultValue
    }
  }

  /**
   * 写入存储值
   */
  function write(value) {
    try {
      if (value === null) {
        window.localStorage.removeItem(key)
      } else {
        window.localStorage.setItem(key, serializer.stringify(value))
      }
      return true
    } catch (error) {
      onError(error)
      return false
    }
  }

  const data = ref(read())

  // 监听变化并自动保存
  watch(
    data,
    (newValue) => {
      write(newValue)
    },
    { deep: true }
  )

  /**
   * 手动刷新
   */
  function refresh() {
    data.value = read()
  }

  /**
   * 删除
   */
  function remove() {
    data.value = null
  }

  return {
    data,
    refresh,
    remove
  }
}

/**
 * 会话存储
 */
export function useSessionStorage(key, defaultValue, options = {}) {
  const {
    serializer = JSON,
    onError = (error) => console.error('SessionStorage Error:', error)
  } = options

  /**
   * 读取存储值
   */
  function read() {
    try {
      const item = window.sessionStorage.getItem(key)
      return item ? serializer.parse(item) : defaultValue
    } catch (error) {
      onError(error)
      return defaultValue
    }
  }

  /**
   * 写入存储值
   */
  function write(value) {
    try {
      if (value === null) {
        window.sessionStorage.removeItem(key)
      } else {
        window.sessionStorage.setItem(key, serializer.stringify(value))
      }
      return true
    } catch (error) {
      onError(error)
      return false
    }
  }

  const data = ref(read())

  // 监听变化并自动保存
  watch(
    data,
    (newValue) => {
      write(newValue)
    },
    { deep: true }
  )

  /**
   * 手动刷新
   */
  function refresh() {
    data.value = read()
  }

  /**
   * 删除
   */
  function remove() {
    data.value = null
  }

  return {
    data,
    refresh,
    remove
  }
}

/**
 * 存储管理器
 */
export class StorageManager {
  constructor(prefix = '') {
    this.prefix = prefix
    this.cache = new Map()
  }

  /**
   * 生成完整的键
   */
  getKey(key) {
    return this.prefix ? `${this.prefix}:${key}` : key
  }

  /**
   * 获取值
   */
  get(key, defaultValue = null) {
    const fullKey = this.getKey(key)

    // 检查缓存
    if (this.cache.has(fullKey)) {
      return this.cache.get(fullKey)
    }

    try {
      const item = window.localStorage.getItem(fullKey)
      const value = item ? JSON.parse(item) : defaultValue

      // 更新缓存
      this.cache.set(fullKey, value)

      return value
    } catch (error) {
      console.error('Get storage error:', error)
      return defaultValue
    }
  }

  /**
   * 设置值
   */
  set(key, value) {
    const fullKey = this.getKey(key)

    try {
      if (value === null || value === undefined) {
        window.localStorage.removeItem(fullKey)
        this.cache.delete(fullKey)
      } else {
        window.localStorage.setItem(fullKey, JSON.stringify(value))
        this.cache.set(fullKey, value)
      }
      return true
    } catch (error) {
      console.error('Set storage error:', error)
      return false
    }
  }

  /**
   * 删除值
   */
  remove(key) {
    const fullKey = this.getKey(key)

    try {
      window.localStorage.removeItem(fullKey)
      this.cache.delete(fullKey)
      return true
    } catch (error) {
      console.error('Remove storage error:', error)
      return false
    }
  }

  /**
   * 清空所有
   */
  clear() {
    if (this.prefix) {
      // 只清除带前缀的
      const keysToRemove = []

      for (let i = 0; i < window.localStorage.length; i++) {
        const key = window.localStorage.key(i)
        if (key && key.startsWith(this.prefix + ':')) {
          keysToRemove.push(key)
        }
      }

      keysToRemove.forEach(key => {
        window.localStorage.removeItem(key)
      })
    } else {
      window.localStorage.clear()
    }

    this.cache.clear()
  }

  /**
   * 获取所有键
   */
  keys() {
    const keys = []

    for (let i = 0; i < window.localStorage.length; i++) {
      const key = window.localStorage.key(i)

      if (this.prefix) {
        if (key && key.startsWith(this.prefix + ':')) {
          keys.push(key.slice(this.prefix.length + 1))
        }
      } else {
        if (key) keys.push(key)
      }
    }

    return keys
  }

  /**
   * 获取存储大小（字节）
   */
  getSize() {
    let size = 0

    for (let i = 0; i < window.localStorage.length; i++) {
      const key = window.localStorage.key(i)

      if (this.prefix) {
        if (key && key.startsWith(this.prefix + ':')) {
          const value = window.localStorage.getItem(key)
          size += key.length + (value?.length || 0)
        }
      } else {
        if (key) {
          const value = window.localStorage.getItem(key)
          size += key.length + (value?.length || 0)
        }
      }
    }

    return size
  }
}

/**
 * 使用存储管理器
 */
export function useStorageManager(prefix = 'app') {
  const manager = new StorageManager(prefix)

  return {
    get: manager.get.bind(manager),
    set: manager.set.bind(manager),
    remove: manager.remove.bind(manager),
    clear: manager.clear.bind(manager),
    keys: manager.keys.bind(manager),
    getSize: manager.getSize.bind(manager)
  }
}
