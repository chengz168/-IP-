// 搜索和过滤 Composable
import { ref, computed, watch } from 'vue'

/**
 * 搜索功能
 */
export function useSearch(items, options = {}) {
  const {
    searchFields = ['name', 'title'], // 搜索的字段
    caseSensitive = false,
    debounce = 300
  } = options

  const searchQuery = ref('')
  const debouncedQuery = ref('')

  let debounceTimer = null

  // 防抖搜索
  watch(searchQuery, (value) => {
    clearTimeout(debounceTimer)
    debounceTimer = setTimeout(() => {
      debouncedQuery.value = value
    }, debounce)
  })

  /**
   * 执行搜索
   */
  const searchResults = computed(() => {
    if (!debouncedQuery.value.trim()) {
      return items.value
    }

    const query = caseSensitive
      ? debouncedQuery.value
      : debouncedQuery.value.toLowerCase()

    return items.value.filter(item => {
      return searchFields.some(field => {
        const value = getNestedValue(item, field)
        if (value === null || value === undefined) return false

        const stringValue = String(value)
        const searchValue = caseSensitive ? stringValue : stringValue.toLowerCase()

        return searchValue.includes(query)
      })
    })
  })

  /**
   * 获取嵌套属性值
   */
  function getNestedValue(obj, path) {
    return path.split('.').reduce((acc, part) => acc?.[part], obj)
  }

  /**
   * 清空搜索
   */
  function clearSearch() {
    searchQuery.value = ''
    debouncedQuery.value = ''
  }

  return {
    searchQuery,
    searchResults,
    clearSearch
  }
}

/**
 * 过滤功能
 */
export function useFilter(items, options = {}) {
  const activeFilters = ref({})

  /**
   * 设置过滤器
   */
  function setFilter(key, value) {
    if (value === null || value === undefined || value === '') {
      delete activeFilters.value[key]
    } else {
      activeFilters.value[key] = value
    }
  }

  /**
   * 清除过滤器
   */
  function clearFilter(key) {
    delete activeFilters.value[key]
  }

  /**
   * 清除所有过滤器
   */
  function clearAllFilters() {
    activeFilters.value = {}
  }

  /**
   * 应用过滤
   */
  const filteredResults = computed(() => {
    if (Object.keys(activeFilters.value).length === 0) {
      return items.value
    }

    return items.value.filter(item => {
      return Object.entries(activeFilters.value).every(([key, value]) => {
        const itemValue = getNestedValue(item, key)

        // 数组类型的过滤（多选）
        if (Array.isArray(value)) {
          return value.length === 0 || value.includes(itemValue)
        }

        // 范围过滤
        if (typeof value === 'object' && (value.min !== undefined || value.max !== undefined)) {
          const numValue = Number(itemValue)
          if (value.min !== undefined && numValue < value.min) return false
          if (value.max !== undefined && numValue > value.max) return false
          return true
        }

        // 精确匹配
        return itemValue === value
      })
    })
  })

  /**
   * 获取嵌套属性值
   */
  function getNestedValue(obj, path) {
    return path.split('.').reduce((acc, part) => acc?.[part], obj)
  }

  return {
    activeFilters,
    filteredResults,
    setFilter,
    clearFilter,
    clearAllFilters
  }
}

/**
 * 排序功能
 */
export function useSort(items, options = {}) {
  const {
    defaultField = null,
    defaultOrder = 'asc' // asc | desc
  } = options

  const sortField = ref(defaultField)
  const sortOrder = ref(defaultOrder)

  /**
   * 设置排序
   */
  function setSort(field, order = null) {
    if (sortField.value === field && order === null) {
      // 切换排序顺序
      sortOrder.value = sortOrder.value === 'asc' ? 'desc' : 'asc'
    } else {
      sortField.value = field
      sortOrder.value = order || 'asc'
    }
  }

  /**
   * 清除排序
   */
  function clearSort() {
    sortField.value = null
    sortOrder.value = 'asc'
  }

  /**
   * 排序后的结果
   */
  const sortedResults = computed(() => {
    if (!sortField.value) {
      return items.value
    }

    const sorted = [...items.value].sort((a, b) => {
      const aValue = getNestedValue(a, sortField.value)
      const bValue = getNestedValue(b, sortField.value)

      // 处理 null/undefined
      if (aValue === null || aValue === undefined) return 1
      if (bValue === null || bValue === undefined) return -1

      // 数字比较
      if (typeof aValue === 'number' && typeof bValue === 'number') {
        return sortOrder.value === 'asc' ? aValue - bValue : bValue - aValue
      }

      // 字符串比较
      const aString = String(aValue)
      const bString = String(bValue)

      if (sortOrder.value === 'asc') {
        return aString.localeCompare(bString, 'zh-CN')
      } else {
        return bString.localeCompare(aString, 'zh-CN')
      }
    })

    return sorted
  })

  /**
   * 获取嵌套属性值
   */
  function getNestedValue(obj, path) {
    return path.split('.').reduce((acc, part) => acc?.[part], obj)
  }

  return {
    sortField,
    sortOrder,
    sortedResults,
    setSort,
    clearSort
  }
}

/**
 * 搜索 + 过滤 + 排序组合
 */
export function useSearchFilterSort(items, options = {}) {
  const search = useSearch(items, options.search)
  const filter = useFilter(search.searchResults, options.filter)
  const sort = useSort(filter.filteredResults, options.sort)

  /**
   * 清除所有
   */
  function clearAll() {
    search.clearSearch()
    filter.clearAllFilters()
    sort.clearSort()
  }

  return {
    // 搜索
    searchQuery: search.searchQuery,
    clearSearch: search.clearSearch,

    // 过滤
    activeFilters: filter.activeFilters,
    setFilter: filter.setFilter,
    clearFilter: filter.clearFilter,
    clearAllFilters: filter.clearAllFilters,

    // 排序
    sortField: sort.sortField,
    sortOrder: sort.sortOrder,
    setSort: sort.setSort,
    clearSort: sort.clearSort,

    // 最终结果
    results: sort.sortedResults,

    // 清除所有
    clearAll
  }
}
