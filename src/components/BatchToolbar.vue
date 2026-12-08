<script setup>
import { computed } from 'vue'
import I from './Icon.vue'

const props = defineProps({
  selectedCount: { type: Number, required: true },
  total: { type: Number, default: 0 },
  actions: { type: Array, default: () => [] },
  disabled: { type: Boolean, default: false },
  compact: { type: Boolean, default: false }
})

const emit = defineEmits(['clear', 'action'])

const selectText = computed(() => {
  if (props.total > 0) {
    return `已选择 ${props.selectedCount} / ${props.total} 项`
  }
  return `已选择 ${props.selectedCount} 项`
})

function handleAction(action) {
  if (props.disabled || action.disabled) return
  emit('action', action.key)
}
</script>

<template>
  <Transition name="batch-toolbar">
    <div v-if="selectedCount > 0" class="batch-toolbar" :class="{ compact }">
      <div class="batch-info">
        <I name="CheckSquare" :size="18" />
        <span class="batch-count">{{ selectText }}</span>
        <button
          class="text-button batch-clear"
          @click="emit('clear')"
          :disabled="disabled"
        >
          取消选择
        </button>
      </div>

      <div class="batch-actions">
        <button
          v-for="action in actions"
          :key="action.key"
          :class="[action.variant || 'default', { disabled: disabled || action.disabled }]"
          :disabled="disabled || action.disabled"
          @click="handleAction(action)"
          :title="action.label"
        >
          <I v-if="action.icon" :name="action.icon" :size="16" />
          <span v-if="!compact">{{ action.label }}</span>
        </button>
      </div>
    </div>
  </Transition>
</template>

<style scoped>
.batch-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 12px 16px;
  background: linear-gradient(135deg, rgba(187, 134, 252, 0.1), rgba(91, 158, 255, 0.1));
  border: 1px solid rgba(187, 134, 252, 0.3);
  border-radius: 10px;
  margin-bottom: 16px;
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.2);
}

.batch-toolbar.compact {
  padding: 8px 12px;
  gap: 12px;
}

.batch-info {
  display: flex;
  align-items: center;
  gap: 10px;
  flex: 1;
  min-width: 0;
}

.batch-count {
  font-size: var(--app-font-size-meta);
  font-weight: 600;
  color: var(--text-primary);
  white-space: nowrap;
}

.batch-clear {
  padding: 4px 8px;
  font-size: var(--app-font-size-micro);
  color: var(--text-muted);
}

.batch-clear:hover:not(:disabled) {
  color: var(--text-secondary);
}

.batch-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

.batch-actions button {
  padding: 8px 14px;
  font-size: var(--app-font-size-meta);
  border-radius: 7px;
  transition: all 0.15s ease;
}

.batch-actions button.default {
  background: var(--surface);
  border-color: var(--border);
  color: var(--text-primary);
}

.batch-actions button.default:hover:not(:disabled) {
  background: var(--surface-hover);
  border-color: var(--border-hover);
}

.batch-actions button.primary {
  background: var(--gradient-primary);
  border: none;
  color: white;
}

.batch-actions button.primary:hover:not(:disabled) {
  box-shadow: 0 4px 12px rgba(96, 68, 245, 0.4);
  transform: translateY(-1px);
}

.batch-actions button.danger {
  background: var(--error-bg);
  border-color: var(--error-border);
  color: var(--error);
}

.batch-actions button.danger:hover:not(:disabled) {
  background: rgba(255, 107, 125, 0.2);
  border-color: var(--error);
}

.batch-actions button:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

/* 紧凑模式下只显示图标 */
.batch-toolbar.compact .batch-actions button span {
  display: none;
}

.batch-toolbar.compact .batch-actions button {
  padding: 8px;
  min-width: 36px;
}

/* 动画 */
.batch-toolbar-enter-active,
.batch-toolbar-leave-active {
  transition: all 0.3s var(--ease-out);
}

.batch-toolbar-enter-from {
  opacity: 0;
  transform: translateY(-10px);
}

.batch-toolbar-leave-to {
  opacity: 0;
  transform: translateY(10px);
}

/* 响应式 */
@media (max-width: 768px) {
  .batch-toolbar {
    flex-direction: column;
    align-items: stretch;
    gap: 12px;
  }

  .batch-info {
    justify-content: space-between;
  }

  .batch-actions {
    width: 100%;
    justify-content: stretch;
  }

  .batch-actions button {
    flex: 1;
    justify-content: center;
  }
}
</style>
