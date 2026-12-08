// 统一错误处理工具

/**
 * 应用错误基类
 */
export class AppError extends Error {
  constructor(message, code, recoverable = true, details = null) {
    super(message)
    this.name = 'AppError'
    this.code = code
    this.recoverable = recoverable
    this.details = details
    this.timestamp = Date.now()
  }
}

/**
 * 错误类型常量
 */
export const ErrorCodes = {
  NETWORK_ERROR: 'NETWORK_ERROR',
  VALIDATION_ERROR: 'VALIDATION_ERROR',
  PERMISSION_DENIED: 'PERMISSION_DENIED',
  RESOURCE_NOT_FOUND: 'RESOURCE_NOT_FOUND',
  OPERATION_TIMEOUT: 'OPERATION_TIMEOUT',
  GENERATION_FAILED: 'GENERATION_FAILED',
  SAVE_FAILED: 'SAVE_FAILED',
  UNKNOWN_ERROR: 'UNKNOWN_ERROR'
}

/**
 * 错误消息映射
 */
const errorMessages = {
  [ErrorCodes.NETWORK_ERROR]: '网络连接失败，请检查网络设置',
  [ErrorCodes.VALIDATION_ERROR]: '输入内容不符合要求',
  [ErrorCodes.PERMISSION_DENIED]: '没有执行此操作的权限',
  [ErrorCodes.RESOURCE_NOT_FOUND]: '资源不存在',
  [ErrorCodes.OPERATION_TIMEOUT]: '操作超时，请重试',
  [ErrorCodes.GENERATION_FAILED]: '生成失败',
  [ErrorCodes.SAVE_FAILED]: '保存失败',
  [ErrorCodes.UNKNOWN_ERROR]: '未知错误，请稍后重试'
}

/**
 * 格式化错误消息
 */
export function formatError(error) {
  if (error instanceof AppError) {
    return {
      message: error.message,
      code: error.code,
      recoverable: error.recoverable,
      details: error.details
    }
  }

  // 处理常见的原生错误
  if (error.message) {
    // 清理 Electron IPC 错误前缀
    const cleanMessage = error.message.replace(
      /^Error invoking remote method '[^']+': (?:Error: )?/u,
      ''
    )
    return {
      message: cleanMessage,
      code: ErrorCodes.UNKNOWN_ERROR,
      recoverable: true,
      details: null
    }
  }

  return {
    message: String(error),
    code: ErrorCodes.UNKNOWN_ERROR,
    recoverable: true,
    details: null
  }
}

/**
 * 包装异步函数，统一错误处理
 */
export function withErrorHandling(fn, errorMessage, errorCode = ErrorCodes.UNKNOWN_ERROR) {
  return async (...args) => {
    try {
      return await fn(...args)
    } catch (error) {
      const formatted = formatError(error)
      throw new AppError(
        errorMessage || formatted.message,
        errorCode,
        true,
        formatted.details
      )
    }
  }
}

/**
 * 安全执行函数（捕获错误但不抛出）
 */
export async function safeExecute(fn, fallback = null) {
  try {
    return await fn()
  } catch (error) {
    console.error('[Safe Execute Error]', error)
    return fallback
  }
}

/**
 * 重试逻辑
 */
export async function withRetry(fn, options = {}) {
  const {
    maxRetries = 3,
    delay = 1000,
    backoff = 2,
    shouldRetry = () => true
  } = options

  let lastError
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fn()
    } catch (error) {
      lastError = error

      if (attempt === maxRetries || !shouldRetry(error, attempt)) {
        throw error
      }

      const waitTime = delay * Math.pow(backoff, attempt)
      await new Promise(resolve => setTimeout(resolve, waitTime))
    }
  }

  throw lastError
}

/**
 * 错误日志记录
 */
export function logError(error, context = {}) {
  const formatted = formatError(error)
  const logEntry = {
    ...formatted,
    context,
    userAgent: navigator.userAgent,
    url: window.location.href,
    timestamp: new Date().toISOString()
  }

  console.error('[App Error]', logEntry)

  // 可以在这里添加远程日志上报
  // 或写入本地日志文件

  return logEntry
}
