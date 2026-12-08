<script setup>
import { computed } from 'vue'
import I from './Icon.vue'

const props = defineProps({
  percent: { type: Number, default: 0 },
  label: { type: String, required: true },
  startTime: { type: Number, default: null },
  cancellable: { type: Boolean, default: true },
  variant: { type: String, default: 'default' }, // default | video | image | audio
  status: { type: String, default: 'running' } // running | success | error | paused
})

const emit = defineEmits(['cancel'])

/**
 * 计算预估剩余时间
 */
const estimatedTime = computed(() => {
  if (!props.startTime || props.percent === 0 || props.percent >= 100) {
    return ''
  }

  const elapsed = Date.now() - props.startTime
  const total = (elapsed / props.percent) * 100
  const remaining = Math.max(0, total - elapsed)

  if (remaining < 60000) {
    return `约 ${Math.ceil(remaining / 1000)} 秒`
  }

  const minutes = Math.ceil(remaining / 60000)
  if (minutes < 60) {
    return `约 ${minutes} 分钟`
  }

  const hours = Math.floor(minutes / 60)
  const mins = minutes % 60
  return `约 ${hours} 小时 ${mins} 分钟`
})

/**
 * 状态图标
 */
const statusIcon = computed(() => {
  switch (props.status) {
    case 'success':
      return 'CheckCircle2'
    case 'error':
      return 'AlertCircle'
    case 'paused':
      return 'Pause'
    default:
      return 'LoaderCircle'
  }
})

/**
 * 格式化百分比
 */
const formattedPercent = computed(() => {
  return Math.min(100, Math.max(0, props.percent)).toFixed(0)
})
</script>

<template>
  <div class="progress-indicator" :class="[variant, status]">
    <div class="progress-header">
      <div class="progress-label-wrapper">
        <I :name="statusIcon" :size="16" :class="{ spin: status === 'running' }" />
        <span class="progress-label">{{ label }}</span>
      </div>
      <button
        v-if="cancellable && status === 'running'"
        class="progress-cancel"
        @click="emit('cancel')"
        title="取消操作"
      >
        <I name="X" :size="14" />
      </button>
    </div>

    <div class="progress-track">
      <div
        class="progress-fill"
        :style="{ width: `${formattedPercent}%` }"
        :class="status"
      ></div>
    </div>

    <div class="progress-footer">
      <span class="progress-percent">{{ formattedPercent }}%</span>
      <span v-if="estimatedTime" class="progress-time">{{ estimatedTime }}</span>
    </div>
  </div>
</template>

<style scoped>
.progress-indicator {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px 16px;
  background: rgba(255, 255, 255, 0.03);
  border: 1px solid rgba(255, 255, 255, 0.06);
  border-radius: 10px;
  min-width: 300px;
}

.progress-indicator.video {
  border-color: rgba(187, 134, 252, 0.3);
  background: rgba(187, 134, 252, 0.05);
}

.progress-indicator.image {
  border-color: rgba(82, 212, 160, 0.3);
  background: rgba(82, 212, 160, 0.05);
}

.progress-indicator.audio {
  border-color: rgba(91, 158, 255, 0.3);
  background: rgba(91, 158, 255, 0.05);
}

.progress-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.progress-label-wrapper {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: 1;
  min-width: 0;
}

.progress-label {
  font-size: var(--app-font-size-meta);
  color: var(--text-secondary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.progress-cancel {
  padding: 4px;
  border: 0;
  background: rgba(255, 90, 109, 0.1);
  color: #ff5a6d;
  border-radius: 4px;
  cursor: pointer;
  flex-shrink: 0;
  transition: all 0.15s ease;
}

.progress-cancel:hover {
  background: rgba(255, 90, 109, 0.2);
}

.progress-track {
  height: 6px;
  background: rgba(255, 255, 255, 0.05);
  border-radius: 3px;
  overflow: hidden;
  position: relative;
}

.progress-fill {
  height: 100%;
  border-radius: 3px;
  background: linear-gradient(90deg, #9657ff, #3659ff);
  transition: width 0.3s ease;
  position: relative;
}

.progress-fill.running {
  background: linear-gradient(90deg, #9657ff, #3659ff);
}

.progress-fill.success {
  background: linear-gradient(90deg, #52d4a0, #3fb87c);
}

.progress-fill.error {
  background: linear-gradient(90deg, #ff6b7d, #ff4961);
}

.progress-fill.paused {
  background: linear-gradient(90deg, #8e9ab2, #6b7280);
}

/* 进度条动画效果 */
.progress-fill.running::after {
  content: '';
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  bottom: 0;
  background: linear-gradient(
    90deg,
    transparent,
    rgba(255, 255, 255, 0.3),
    transparent
  );
  animation: progress-shimmer 2s infinite;
}

@keyframes progress-shimmer {
  0% {
    transform: translateX(-100%);
  }
  100% {
    transform: translateX(100%);
  }
}

.progress-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.progress-percent {
  font-size: var(--app-font-size-micro);
  font-weight: 600;
  color: var(--text-primary);
  font-variant-numeric: tabular-nums;
}

.progress-time {
  font-size: var(--app-font-size-micro);
  color: var(--text-muted);
}

.spin {
  animation: spin 1s linear infinite;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}
</style>
