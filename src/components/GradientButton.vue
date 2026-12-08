<script setup>
import {computed} from 'vue';
import I from './Icon.vue';

const props = defineProps({
  variant: {
    type: String,
    default: 'primary' // primary, accent, success, warning, danger, ghost
  },
  size: {
    type: String,
    default: 'md' // sm, md, lg
  },
  icon: {
    type: String,
    default: null
  },
  iconRight: {
    type: Boolean,
    default: false
  },
  loading: {
    type: Boolean,
    default: false
  },
  disabled: {
    type: Boolean,
    default: false
  },
  fullWidth: {
    type: Boolean,
    default: false
  }
});

const emit = defineEmits(['click']);

const handleClick = (event) => {
  if (!props.disabled && !props.loading) {
    emit('click', event);
  }
};

const iconSize = computed(() => {
  const sizeMap = {
    sm: 14,
    md: 16,
    lg: 18
  };
  return sizeMap[props.size] || 16;
});
</script>

<template>
  <button
    class="gradient-button"
    :class="[
      `gradient-button-${variant}`,
      `gradient-button-${size}`,
      {
        'gradient-button-loading': loading,
        'gradient-button-disabled': disabled,
        'gradient-button-full-width': fullWidth,
        'gradient-button-icon-only': !$slots.default && icon
      }
    ]"
    :disabled="disabled || loading"
    @click="handleClick"
  >
    <!-- 渐变背景层 -->
    <div class="gradient-button-bg" />

    <!-- 光晕效果 -->
    <div class="gradient-button-glow" />

    <!-- 内容 -->
    <span class="gradient-button-content">
      <!-- 左侧图标 -->
      <span v-if="icon && !iconRight && !loading" class="gradient-button-icon">
        <I :name="icon" :size="iconSize" />
      </span>

      <!-- 加载图标 -->
      <span v-if="loading" class="gradient-button-icon gradient-button-spinner">
        <I name="LoaderCircle" :size="iconSize" class="animate-spin" />
      </span>

      <!-- 文字内容 -->
      <span v-if="$slots.default" class="gradient-button-text">
        <slot />
      </span>

      <!-- 右侧图标 -->
      <span v-if="icon && iconRight && !loading" class="gradient-button-icon">
        <I :name="icon" :size="iconSize" />
      </span>
    </span>

    <!-- 波纹效果 -->
    <span class="gradient-button-ripple" />
  </button>
</template>

<style scoped>
.gradient-button {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-weight: var(--font-weight-medium);
  border-radius: var(--radius-md);
  border: none;
  cursor: pointer;
  transition: all var(--transition-base);
  overflow: hidden;
  user-select: none;
  -webkit-tap-highlight-color: transparent;
}

.gradient-button-full-width {
  width: 100%;
}

/* Sizes */
.gradient-button-sm {
  height: var(--button-height-sm);
  padding: 0 var(--spacing-md);
  font-size: var(--font-size-sm);
  gap: var(--spacing-xs);
}

.gradient-button-md {
  height: var(--button-height-md);
  padding: 0 var(--spacing-lg);
  font-size: var(--font-size-base);
  gap: var(--spacing-sm);
}

.gradient-button-lg {
  height: var(--button-height-lg);
  padding: 0 var(--spacing-xl);
  font-size: var(--font-size-lg);
  gap: var(--spacing-sm);
}

.gradient-button-icon-only {
  padding: 0;
  aspect-ratio: 1;
}

/* Background layer */
.gradient-button-bg {
  position: absolute;
  inset: 0;
  transition: all var(--transition-base);
  z-index: 0;
}

/* Glow layer */
.gradient-button-glow {
  position: absolute;
  inset: -4px;
  opacity: 0;
  transition: opacity var(--transition-base);
  filter: blur(12px);
  z-index: -1;
}

.gradient-button:hover .gradient-button-glow:not(.gradient-button-disabled .gradient-button-glow) {
  opacity: 0.6;
}

/* Content */
.gradient-button-content {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: inherit;
  z-index: 1;
}

.gradient-button-text {
  white-space: nowrap;
}

.gradient-button-icon {
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

/* Ripple effect */
.gradient-button-ripple {
  position: absolute;
  border-radius: 50%;
  background: rgba(255, 255, 255, 0.5);
  transform: scale(0);
  pointer-events: none;
}

.gradient-button:active .gradient-button-ripple:not(.gradient-button-disabled .gradient-button-ripple) {
  animation: ripple 0.6s ease-out;
}

/* Variants */
.gradient-button-primary .gradient-button-bg {
  background: var(--gradient-primary);
}

.gradient-button-primary:hover:not(:disabled) .gradient-button-bg {
  background: var(--gradient-primary-hover);
}

.gradient-button-primary .gradient-button-glow {
  background: var(--gradient-primary);
}

.gradient-button-primary {
  color: white;
  box-shadow: var(--shadow-primary);
}

.gradient-button-accent .gradient-button-bg {
  background: var(--gradient-accent);
}

.gradient-button-accent:hover:not(:disabled) .gradient-button-bg {
  background: var(--gradient-accent-hover);
}

.gradient-button-accent .gradient-button-glow {
  background: var(--gradient-accent);
}

.gradient-button-accent {
  color: white;
  box-shadow: var(--shadow-accent);
}

.gradient-button-success .gradient-button-bg {
  background: var(--gradient-success);
}

.gradient-button-success:hover:not(:disabled) .gradient-button-bg {
  background: var(--gradient-success-hover);
}

.gradient-button-success .gradient-button-glow {
  background: var(--gradient-success);
}

.gradient-button-success {
  color: white;
  box-shadow: var(--shadow-success);
}

.gradient-button-warning .gradient-button-bg {
  background: var(--gradient-warning);
}

.gradient-button-warning {
  color: white;
  box-shadow: var(--shadow-md);
}

.gradient-button-danger .gradient-button-bg {
  background: var(--gradient-danger);
}

.gradient-button-danger {
  color: white;
  box-shadow: var(--shadow-md);
}

.gradient-button-ghost {
  background: transparent;
  color: var(--text-primary);
  border: 1px solid var(--glass-border);
}

.gradient-button-ghost:hover:not(:disabled) {
  background: var(--glass-bg-hover);
  border-color: rgba(255, 255, 255, 0.3);
}

.gradient-button-ghost .gradient-button-bg,
.gradient-button-ghost .gradient-button-glow {
  display: none;
}

/* States */
.gradient-button:hover:not(:disabled) {
  transform: translateY(-2px);
}

.gradient-button:active:not(:disabled) {
  transform: translateY(0);
}

.gradient-button-disabled,
.gradient-button:disabled {
  opacity: 0.5;
  cursor: not-allowed;
  transform: none !important;
}

.gradient-button-loading {
  cursor: wait;
}

/* Focus visible for keyboard navigation */
.gradient-button:focus-visible {
  outline: 2px solid rgba(102, 126, 234, 0.5);
  outline-offset: 2px;
}
</style>
