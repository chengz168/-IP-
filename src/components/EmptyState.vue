<script setup>
import I from './Icon.vue'

const props = defineProps({
  icon: { type: String, default: 'Inbox' },
  title: { type: String, required: true },
  description: { type: String, default: null },
  actionLabel: { type: String, default: null },
  secondaryActionLabel: { type: String, default: null },
  compact: { type: Boolean, default: false }
})

const emit = defineEmits(['action', 'secondary-action'])
</script>

<template>
  <div class="empty-state" :class="{ compact }">
    <div class="empty-icon">
      <I :name="icon" :size="compact ? 32 : 48" />
    </div>

    <h3 class="empty-title">{{ title }}</h3>

    <p v-if="description" class="empty-description">{{ description }}</p>

    <div v-if="actionLabel || secondaryActionLabel || $slots.actions" class="empty-actions">
      <slot name="actions">
        <button
          v-if="actionLabel"
          class="primary"
          @click="emit('action')"
        >
          {{ actionLabel }}
        </button>

        <button
          v-if="secondaryActionLabel"
          class="secondary"
          @click="emit('secondary-action')"
        >
          {{ secondaryActionLabel }}
        </button>
      </slot>
    </div>

    <!-- 额外内容插槽 -->
    <div v-if="$slots.extra" class="empty-extra">
      <slot name="extra"></slot>
    </div>
  </div>
</template>

<style scoped>
.empty-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  text-align: center;
  padding: 60px 40px;
  min-height: 320px;
  gap: 16px;
}

.empty-state.compact {
  padding: 40px 20px;
  min-height: 200px;
  gap: 12px;
}

.empty-icon {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 80px;
  height: 80px;
  border-radius: 50%;
  background: rgba(255, 255, 255, 0.03);
  border: 2px solid rgba(255, 255, 255, 0.06);
  color: var(--text-muted);
  margin-bottom: 8px;
  transition: all 0.3s ease;
}

.empty-state.compact .empty-icon {
  width: 60px;
  height: 60px;
  margin-bottom: 4px;
}

.empty-state:hover .empty-icon {
  background: rgba(255, 255, 255, 0.05);
  border-color: rgba(255, 255, 255, 0.1);
  transform: scale(1.05);
}

.empty-title {
  font-size: var(--app-font-size-xl);
  font-weight: 600;
  color: var(--text-primary);
  margin: 0;
  line-height: 1.4;
}

.empty-state.compact .empty-title {
  font-size: var(--app-font-size-lg);
}

.empty-description {
  font-size: var(--app-font-size-meta);
  color: var(--text-muted);
  line-height: 1.7;
  max-width: 400px;
  margin: 0;
}

.empty-state.compact .empty-description {
  font-size: var(--app-font-size-sm);
  max-width: 300px;
}

.empty-actions {
  display: flex;
  gap: 12px;
  margin-top: 8px;
  flex-wrap: wrap;
  justify-content: center;
}

.empty-actions button {
  min-width: 120px;
}

.empty-extra {
  margin-top: 16px;
  width: 100%;
  max-width: 500px;
}

/* 动画变体 */
@keyframes empty-float {
  0%, 100% {
    transform: translateY(0);
  }
  50% {
    transform: translateY(-8px);
  }
}

.empty-icon {
  animation: empty-float 3s ease-in-out infinite;
}

/* 响应式 */
@media (max-width: 768px) {
  .empty-state {
    padding: 40px 20px;
    min-height: 240px;
  }

  .empty-title {
    font-size: var(--app-font-size-lg);
  }

  .empty-description {
    font-size: var(--app-font-size-sm);
  }

  .empty-actions {
    flex-direction: column;
    width: 100%;
    max-width: 240px;
  }

  .empty-actions button {
    width: 100%;
  }
}
</style>
