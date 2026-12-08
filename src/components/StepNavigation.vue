<script setup>
import {computed, inject} from 'vue';
import I from './Icon.vue';

const props = defineProps({
  currentStep: {
    type: Number,
    default: 0
  },
  steps: {
    type: Array,
    required: true
  }
});

const emit = defineEmits(['navigate']);

const {draft} = inject('studio');

// 获取每个步骤的状态
const getStepStatus = (index) => {
  if (!draft.value) return 'todo';

  const stepStatuses = [
    draft.value.sourceText ? 'completed' : 'todo',
    draft.value.confirmed ? 'completed' : draft.value.rewrite ? 'active' : 'todo',
    draft.value.speech?.assetId ? 'completed' : 'todo',
    draft.value.video?.assetId ? 'completed' : 'todo',
    draft.value.edit?.resultId ? 'completed' : 'todo',
    draft.value.cover?.assetId ? 'completed' : 'todo',
    draft.value.publish?.recordId ? 'completed' : 'todo'
  ];

  const status = stepStatuses[index];

  if (index === props.currentStep) {
    return status === 'completed' ? 'completed' : 'active';
  }

  return status;
};

// 计算整体进度
const overallProgress = computed(() => {
  if (!draft.value) return 0;
  const completedCount = props.steps.filter((_, index) =>
    getStepStatus(index) === 'completed'
  ).length;
  return (completedCount / props.steps.length) * 100;
});

// 是否可以导航到某个步骤
const canNavigate = (index) => {
  if (index < props.currentStep) return true;
  if (index === props.currentStep) return true;
  if (index > 0 && getStepStatus(index - 1) === 'completed') return true;
  return index === 0;
};

const handleStepClick = (index) => {
  if (canNavigate(index) && index !== props.currentStep) {
    emit('navigate', index);
  }
};
</script>

<template>
  <div class="step-navigation">
    <!-- 步骤列表 -->
    <div class="step-list">
      <div
        v-for="(step, index) in steps"
        :key="index"
        class="step-item"
        :class="{
          'step-active': index === currentStep,
          'step-completed': getStepStatus(index) === 'completed',
          'step-clickable': canNavigate(index)
        }"
        @click="handleStepClick(index)"
      >
        <!-- 步骤圆圈 -->
        <div class="step-circle">
          <I v-if="getStepStatus(index) === 'completed'" name="Check" :size="16" />
          <span v-else class="step-number">{{ index + 1 }}</span>
        </div>

        <!-- 步骤标题 -->
        <div class="step-label">{{ step.name }}</div>

        <!-- 连接线 -->
        <div
          v-if="index < steps.length - 1"
          class="step-line"
          :class="{ 'step-line-completed': getStepStatus(index) === 'completed' }"
        />
      </div>
    </div>

    <!-- 进度条 -->
    <div class="step-progress">
      <div class="step-progress-fill" :style="{ width: `${overallProgress}%` }" />
    </div>
  </div>
</template>

<style scoped>
.step-navigation {
  position: relative;
  background: var(--bg-elevated);
  border-bottom: 1px solid var(--border-color);
  padding: var(--spacing-md) var(--spacing-xl);
}

.step-list {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0;
  max-width: 1200px;
  margin: 0 auto;
}

.step-item {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--spacing-xs);
  flex: 1;
  cursor: not-allowed;
  transition: all var(--transition);
  padding: var(--spacing-xs);
}

.step-clickable {
  cursor: pointer;
}

.step-clickable:hover {
  opacity: 0.8;
}

.step-circle {
  width: 32px;
  height: 32px;
  border-radius: 50%;
  background: rgba(255, 255, 255, 0.05);
  border: 1px solid var(--border-color);
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--text-tertiary);
  font-weight: 500;
  font-size: 13px;
  transition: all var(--transition);
  z-index: 2;
}

.step-active .step-circle {
  background: var(--primary);
  border-color: var(--primary);
  color: white;
}

.step-completed .step-circle {
  background: var(--success);
  border-color: var(--success);
  color: white;
}

.step-number {
  font-size: 13px;
}

.step-label {
  font-size: 12px;
  color: var(--text-tertiary);
  font-weight: 400;
  text-align: center;
  transition: color var(--transition);
  white-space: nowrap;
}

.step-active .step-label {
  color: var(--text-primary);
  font-weight: 500;
}

.step-completed .step-label {
  color: var(--text-secondary);
}

.step-line {
  position: absolute;
  left: 50%;
  top: 16px;
  width: 100%;
  height: 1px;
  background: var(--border-color);
  transition: background var(--transition);
  z-index: 1;
}

.step-item:last-child .step-line {
  display: none;
}

.step-line-completed {
  background: var(--success);
}

.step-progress {
  position: absolute;
  bottom: 0;
  left: 0;
  right: 0;
  height: 2px;
  background: rgba(255, 255, 255, 0.03);
  overflow: hidden;
}

.step-progress-fill {
  height: 100%;
  background: var(--primary);
  transition: width 400ms ease;
}

/* 响应式 */
@media (max-width: 1024px) {
  .step-navigation {
    padding: var(--spacing-md);
  }

  .step-label {
    font-size: 12px;
  }

  .step-circle {
    width: 32px;
    height: 32px;
  }

  .step-line {
    top: 16px;
  }
}

@media (max-width: 768px) {
  .step-label {
    display: none;
  }

  .step-item {
    flex: 0 0 auto;
  }

  .step-list {
    gap: var(--spacing-lg);
    overflow-x: auto;
    justify-content: flex-start;
    padding: 0 var(--spacing-sm);
  }

  .step-line {
    display: none;
  }
}
</style>
