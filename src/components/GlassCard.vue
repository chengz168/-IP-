<script setup>
import {computed} from 'vue';

const props = defineProps({
  variant: {
    type: String,
    default: 'default', // default, primary, accent, success, warning, danger
    validator: (value) => [
      'default',
      'primary',
      'accent',
      'success',
      'warning',
      'danger',
      'info'
    ].includes(value)
  },
  hover: {
    type: Boolean,
    default: false
  },
  clickable: {
    type: Boolean,
    default: false
  },
  padding: {
    type: String,
    default: 'md' // none, sm, md, lg, xl
  }
});

const emit = defineEmits(['click']);

const paddingClass = computed(() => {
  const paddingMap = {
    none: 'padding-none',
    sm: 'padding-sm',
    md: 'padding-md',
    lg: 'padding-lg',
    xl: 'padding-xl'
  };
  return paddingMap[props.padding] || 'padding-md';
});

const handleClick = (event) => {
  if (props.clickable) {
    emit('click', event);
  }
};
</script>

<template>
  <div
    class="glass-card"
    :class="[
      `glass-card-${variant}`,
      paddingClass,
      {
        'glass-card-hover': hover,
        'glass-card-clickable': clickable
      }
    ]"
    @click="handleClick"
  >
    <slot />
  </div>
</template>

<style scoped>
.glass-card {
  background: var(--glass-bg);
  backdrop-filter: blur(var(--glass-blur));
  border: 1px solid var(--glass-border);
  border-radius: var(--radius-lg);
  transition: all var(--transition-base);
  position: relative;
  overflow: hidden;
}

/* Padding variants */
.padding-none {
  padding: 0;
}

.padding-sm {
  padding: var(--spacing-sm);
}

.padding-md {
  padding: var(--spacing-md);
}

.padding-lg {
  padding: var(--spacing-lg);
}

.padding-xl {
  padding: var(--spacing-xl);
}

/* Color variants */
.glass-card-default {
  background: var(--glass-bg);
  border-color: var(--glass-border);
}

.glass-card-primary {
  background: linear-gradient(135deg,
    rgba(102, 126, 234, 0.1) 0%,
    rgba(118, 75, 162, 0.1) 100%);
  border-color: rgba(102, 126, 234, 0.3);
}

.glass-card-accent {
  background: linear-gradient(135deg,
    rgba(240, 147, 251, 0.1) 0%,
    rgba(245, 87, 108, 0.1) 100%);
  border-color: rgba(240, 147, 251, 0.3);
}

.glass-card-success {
  background: linear-gradient(135deg,
    rgba(79, 172, 254, 0.1) 0%,
    rgba(0, 242, 254, 0.1) 100%);
  border-color: rgba(79, 172, 254, 0.3);
}

.glass-card-warning {
  background: linear-gradient(135deg,
    rgba(250, 112, 154, 0.1) 0%,
    rgba(254, 225, 64, 0.1) 100%);
  border-color: rgba(250, 112, 154, 0.3);
}

.glass-card-danger {
  background: linear-gradient(135deg,
    rgba(255, 107, 107, 0.1) 0%,
    rgba(238, 90, 111, 0.1) 100%);
  border-color: rgba(255, 107, 107, 0.3);
}

.glass-card-info {
  background: linear-gradient(135deg,
    rgba(106, 17, 203, 0.1) 0%,
    rgba(37, 117, 252, 0.1) 100%);
  border-color: rgba(106, 17, 203, 0.3);
}

/* Hover effect */
.glass-card-hover:hover {
  background: var(--glass-bg-hover);
  border-color: rgba(255, 255, 255, 0.3);
  transform: translateY(-2px);
  box-shadow: var(--shadow-lg);
}

.glass-card-clickable {
  cursor: pointer;
}

.glass-card-clickable:active {
  transform: translateY(0);
}

/* Gradient overlay for depth */
.glass-card::before {
  content: '';
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  height: 1px;
  background: linear-gradient(90deg,
    transparent,
    rgba(255, 255, 255, 0.2),
    transparent);
  opacity: 0.5;
}

/* Inner shadow for depth */
.glass-card::after {
  content: '';
  position: absolute;
  inset: 0;
  border-radius: inherit;
  box-shadow: inset 0 1px 2px rgba(255, 255, 255, 0.1);
  pointer-events: none;
}
</style>
