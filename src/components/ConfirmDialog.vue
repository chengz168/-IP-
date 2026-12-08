<script setup>
import I from './Icon.vue'

const props = defineProps({
  open: { type: Boolean, default: false },
  title: { type: String, required: true },
  message: { type: String, required: true },
  confirmText: { type: String, default: '确认' },
  cancelText: { type: String, default: '取消' },
  variant: { type: String, default: 'default' }, // default | danger | warning
  icon: { type: String, default: null },
  loading: { type: Boolean, default: false }
})

const emit = defineEmits(['confirm', 'cancel', 'update:open'])

function handleConfirm() {
  emit('confirm')
  emit('update:open', false)
}

function handleCancel() {
  emit('cancel')
  emit('update:open', false)
}

function handleBackdropClick(e) {
  if (e.target === e.currentTarget && !props.loading) {
    handleCancel()
  }
}
</script>

<template>
  <Teleport to="body">
    <Transition name="modal">
      <div
        v-if="open"
        class="modal-backdrop confirm-backdrop"
        @click="handleBackdropClick"
      >
        <div class="confirm-dialog" :class="variant" role="alertdialog" aria-modal="true">
          <div v-if="icon" class="confirm-icon" :class="variant">
            <I :name="icon" :size="32" />
          </div>

          <div class="confirm-content">
            <h2 class="confirm-title">{{ title }}</h2>
            <p class="confirm-message">{{ message }}</p>
          </div>

          <div class="confirm-actions">
            <button
              class="confirm-cancel"
              @click="handleCancel"
              :disabled="loading"
            >
              {{ cancelText }}
            </button>

            <button
              class="confirm-button"
              :class="variant"
              @click="handleConfirm"
              :disabled="loading"
            >
              <I v-if="loading" name="LoaderCircle" :size="16" class="spin" />
              <span>{{ confirmText }}</span>
            </button>
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.confirm-backdrop {
  position: fixed;
  inset: 0;
  background: rgba(10, 11, 23, 0.8);
  backdrop-filter: blur(4px);
  z-index: 1000;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
}

.confirm-dialog {
  width: 100%;
  max-width: 420px;
  background: var(--panel);
  border: 1px solid var(--border);
  border-radius: 16px;
  padding: 24px;
  box-shadow: var(--shadow-xl);
  display: flex;
  flex-direction: column;
  gap: 20px;
}

.confirm-icon {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 56px;
  height: 56px;
  border-radius: 50%;
  margin: 0 auto;
}

.confirm-icon.default {
  background: rgba(91, 158, 255, 0.1);
  color: var(--info);
}

.confirm-icon.danger {
  background: rgba(255, 107, 125, 0.1);
  color: var(--error);
}

.confirm-icon.warning {
  background: rgba(255, 182, 72, 0.1);
  color: var(--warning);
}

.confirm-content {
  text-align: center;
}

.confirm-title {
  font-size: var(--app-font-size-xl);
  font-weight: 600;
  color: var(--text-primary);
  margin: 0 0 12px;
  line-height: 1.4;
}

.confirm-message {
  font-size: var(--app-font-size-meta);
  color: var(--text-secondary);
  line-height: 1.7;
  margin: 0;
  white-space: pre-wrap;
}

.confirm-actions {
  display: flex;
  gap: 12px;
  margin-top: 4px;
}

.confirm-cancel,
.confirm-button {
  flex: 1;
  min-height: 44px;
  border-radius: 10px;
  font-size: var(--app-font-size-meta);
  font-weight: 500;
  transition: all 0.15s ease;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
}

.confirm-cancel {
  background: var(--surface);
  border: 1px solid var(--border);
  color: var(--text-secondary);
}

.confirm-cancel:hover:not(:disabled) {
  background: var(--surface-hover);
  border-color: var(--border-hover);
}

.confirm-button {
  border: none;
  color: white;
}

.confirm-button.default {
  background: var(--gradient-primary);
}

.confirm-button.default:hover:not(:disabled) {
  box-shadow: 0 4px 12px rgba(96, 68, 245, 0.4);
}

.confirm-button.danger {
  background: linear-gradient(108deg, #ff6b7d, #ff4961);
}

.confirm-button.danger:hover:not(:disabled) {
  box-shadow: 0 4px 12px rgba(255, 107, 125, 0.4);
}

.confirm-button.warning {
  background: linear-gradient(108deg, #ffb648, #ff9500);
}

.confirm-button.warning:hover:not(:disabled) {
  box-shadow: 0 4px 12px rgba(255, 182, 72, 0.4);
}

.confirm-cancel:disabled,
.confirm-button:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.spin {
  animation: spin 1s linear infinite;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}

/* 动画 */
.modal-enter-active,
.modal-leave-active {
  transition: all 0.3s var(--ease-out);
}

.modal-enter-active .confirm-dialog,
.modal-leave-active .confirm-dialog {
  transition: all 0.3s var(--ease-out);
}

.modal-enter-from,
.modal-leave-to {
  opacity: 0;
}

.modal-enter-from .confirm-dialog,
.modal-leave-to .confirm-dialog {
  opacity: 0;
  transform: scale(0.95) translateY(20px);
}

/* 响应式 */
@media (max-width: 480px) {
  .confirm-dialog {
    max-width: 100%;
    padding: 20px;
  }

  .confirm-actions {
    flex-direction: column-reverse;
  }

  .confirm-cancel,
  .confirm-button {
    width: 100%;
  }
}
</style>
