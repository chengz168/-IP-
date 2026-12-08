// 表单验证 Composable
import { ref, computed, watch } from 'vue'

/**
 * 内置验证规则
 */
export const validators = {
  required: (message = '此字段为必填项') => (value) => {
    if (value === null || value === undefined || value === '') {
      return message
    }
    if (typeof value === 'string' && value.trim() === '') {
      return message
    }
    return null
  },

  minLength: (min, message) => (value) => {
    if (!value) return null
    const length = String(value).length
    if (length < min) {
      return message || `至少需要 ${min} 个字符（当前 ${length} 个）`
    }
    return null
  },

  maxLength: (max, message) => (value) => {
    if (!value) return null
    const length = String(value).length
    if (length > max) {
      return message || `最多 ${max} 个字符（当前 ${length} 个）`
    }
    return null
  },

  pattern: (regex, message = '格式不正确') => (value) => {
    if (!value) return null
    if (!regex.test(String(value))) {
      return message
    }
    return null
  },

  email: (message = '请输入有效的邮箱地址') => (value) => {
    if (!value) return null
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
    if (!emailRegex.test(String(value))) {
      return message
    }
    return null
  },

  url: (message = '请输入有效的 URL') => (value) => {
    if (!value) return null
    try {
      new URL(String(value))
      return null
    } catch {
      return message
    }
  },

  number: (message = '请输入有效的数字') => (value) => {
    if (value === '' || value === null || value === undefined) return null
    if (isNaN(Number(value))) {
      return message
    }
    return null
  },

  integer: (message = '请输入整数') => (value) => {
    if (value === '' || value === null || value === undefined) return null
    if (!Number.isInteger(Number(value))) {
      return message
    }
    return null
  },

  min: (min, message) => (value) => {
    if (value === '' || value === null || value === undefined) return null
    const num = Number(value)
    if (num < min) {
      return message || `值不能小于 ${min}`
    }
    return null
  },

  max: (max, message) => (value) => {
    if (value === '' || value === null || value === undefined) return null
    const num = Number(value)
    if (num > max) {
      return message || `值不能大于 ${max}`
    }
    return null
  },

  apiKey: (message = 'API 密钥格式不正确') => (value) => {
    if (!value) return null
    // 通用 API 密钥格式验证（至少 20 个字符，包含字母和数字）
    if (String(value).length < 20) {
      return 'API 密钥长度至少为 20 个字符'
    }
    if (!/[a-zA-Z]/.test(value) || !/[0-9]/.test(value)) {
      return message
    }
    return null
  },

  custom: (fn, message = '验证失败') => (value) => {
    try {
      const result = fn(value)
      if (result === true) return null
      if (result === false) return message
      return result // 返回自定义错误消息
    } catch (error) {
      return message
    }
  }
}

/**
 * 表单字段验证
 */
export function useFormField(initialValue = '', rules = []) {
  const value = ref(initialValue)
  const error = ref(null)
  const touched = ref(false)
  const validating = ref(false)

  const isValid = computed(() => error.value === null)
  const hasError = computed(() => touched.value && error.value !== null)

  async function validate() {
    if (rules.length === 0) return true

    validating.value = true
    error.value = null

    try {
      for (const rule of rules) {
        const result = await Promise.resolve(rule(value.value))
        if (result !== null) {
          error.value = result
          return false
        }
      }
      return true
    } finally {
      validating.value = false
    }
  }

  function touch() {
    touched.value = true
  }

  function reset() {
    value.value = initialValue
    error.value = null
    touched.value = false
  }

  function setError(message) {
    error.value = message
    touched.value = true
  }

  // 失焦时验证
  async function handleBlur() {
    touch()
    await validate()
  }

  // 实时验证（可选，对某些字段启用）
  watch(value, async () => {
    if (touched.value) {
      await validate()
    }
  })

  return {
    value,
    error,
    touched,
    validating,
    isValid,
    hasError,
    validate,
    touch,
    reset,
    setError,
    handleBlur
  }
}

/**
 * 表单验证
 */
export function useForm(fields) {
  const isValidating = ref(false)

  const isValid = computed(() => {
    return Object.values(fields).every(field => field.isValid)
  })

  const hasErrors = computed(() => {
    return Object.values(fields).some(field => field.hasError)
  })

  async function validate() {
    isValidating.value = true

    try {
      const results = await Promise.all(
        Object.values(fields).map(field => field.validate())
      )

      // 标记所有字段为已触摸
      Object.values(fields).forEach(field => field.touch())

      return results.every(result => result === true)
    } finally {
      isValidating.value = false
    }
  }

  function reset() {
    Object.values(fields).forEach(field => field.reset())
  }

  function touch() {
    Object.values(fields).forEach(field => field.touch())
  }

  return {
    fields,
    isValid,
    hasErrors,
    isValidating,
    validate,
    reset,
    touch
  }
}

/**
 * 异步验证辅助函数
 */
export function asyncValidator(fn, message = '验证失败') {
  let timeout
  let lastPromise

  return async (value) => {
    // 防抖
    clearTimeout(timeout)

    return new Promise((resolve) => {
      timeout = setTimeout(async () => {
        try {
          const promise = fn(value)
          lastPromise = promise

          const result = await promise

          // 如果有更新的请求，忽略这个结果
          if (promise !== lastPromise) {
            return
          }

          if (result === true) {
            resolve(null)
          } else if (result === false) {
            resolve(message)
          } else {
            resolve(result)
          }
        } catch (error) {
          resolve(message)
        }
      }, 300) // 300ms 防抖
    })
  }
}
