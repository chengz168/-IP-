// 剪贴板操作 Composable
import { ref } from 'vue'

/**
 * 剪贴板操作
 */
export function useClipboard(options = {}) {
  const {
    onSuccess = null,
    onError = null
  } = options

  const isSupported = ref(typeof navigator !== 'undefined' && 'clipboard' in navigator)
  const copied = ref(false)
  const error = ref(null)

  let resetTimer = null

  /**
   * 复制文本到剪贴板
   */
  async function copy(text) {
    if (!isSupported.value) {
      const err = new Error('剪贴板 API 不支持')
      error.value = err
      if (onError) onError(err)
      return false
    }

    try {
      await navigator.clipboard.writeText(text)
      copied.value = true
      error.value = null

      // 2秒后重置状态
      clearTimeout(resetTimer)
      resetTimer = setTimeout(() => {
        copied.value = false
      }, 2000)

      if (onSuccess) onSuccess(text)
      return true
    } catch (err) {
      copied.value = false
      error.value = err
      if (onError) onError(err)
      return false
    }
  }

  /**
   * 从剪贴板读取文本
   */
  async function read() {
    if (!isSupported.value) {
      const err = new Error('剪贴板 API 不支持')
      error.value = err
      return null
    }

    try {
      const text = await navigator.clipboard.readText()
      error.value = null
      return text
    } catch (err) {
      error.value = err
      return null
    }
  }

  return {
    isSupported,
    copied,
    error,
    copy,
    read
  }
}
