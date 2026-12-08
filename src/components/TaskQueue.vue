<script setup>
import { computed } from 'vue'
import I from './Icon.vue'

const props = defineProps({
  tasks: { type: Array, required: true },
  activeTasks: { type: Number, default: 0 },
  completedTasks: { type: Number, default: 0 },
  failedTasks: { type: Number, default: 0 },
  compact: { type: Boolean, default: false }
})

const emit = defineEmits(['cancel', 'retry', 'clear'])

const progress = computed(() => {
  const total = props.tasks.length
  return total > 0 ? (props.completedTasks / total) * 100 : 0
})

const statusIcon = {
  pending: 'Clock',
  running: 'LoaderCircle',
  completed: 'CheckCircle2',
  failed: 'XCircle'
}

const statusColor = {
  pending: 'muted',
  running: 'info',
  completed: 'success',
  failed: 'error'
}

function getTaskStatusText(status) {
  const map = {
    pending: '等待中',
    running: '执行中',
    completed: '已完成',
    failed: '失败'
  }
  return map[status] || status
}
</script>

<template>
  <div class="task-queue" :class="{ compact }">
    <div class="task-queue-header">
      <div class="task-queue-stats">
        <span class="stat">
          <I name="ListTodo" :size="16" />
          总计: {{ tasks.length }}
        </span>
        <span class="stat info">
          <I name="LoaderCircle" :size="16" class="spin" />
          进行中: {{ activeTasks }}
        </span>
        <span class="stat success">
          <I name="CheckCircle2" :size="16" />
          已完成: {{ completedTasks }}
        </span>
        <span v-if="failedTasks > 0" class="stat error">
          <I name="XCircle" :size="16" />
          失败: {{ failedTasks }}
        </span>
      </div>

      <button
        v-if="tasks.length > 0"
        class="text-button"
        @click="emit('clear')"
        :disabled="activeTasks > 0"
      >
        清空队列
      </button>
    </div>

    <div v-if="activeTasks > 0" class="task-progress">
      <div class="progress-bar">
        <div class="progress-fill" :style="{ width: `${progress}%` }"></div>
      </div>
      <span class="progress-text">{{ Math.round(progress) }}%</span>
    </div>

    <div class="task-list" :class="{ 'has-scroll': tasks.length > 5 }">
      <div
        v-for="task in tasks"
        :key="task.id"
        class="task-item"
        :class="[task.status, { compact }]"
      >
        <div class="task-icon">
          <I
            :name="statusIcon[task.status]"
            :size="compact ? 16 : 18"
            :class="{ spin: task.status === 'running' }"
          />
        </div>

        <div class="task-content">
          <div class="task-id">{{ task.id }}</div>
          <div v-if="task.error" class="task-error">
            {{ task.error.message }}
          </div>
        </div>

        <div class="task-status">
          <span :class="statusColor[task.status]">
            {{ getTaskStatusText(task.status) }}
          </span>
        </div>

        <div v-if="task.status === 'failed'" class="task-actions">
          <button
            class="icon-button"
            @click="emit('retry', task.id)"
            title="重试"
          >
            <I name="RotateCw" :size="14" />
          </button>
        </div>

        <button
          v-if="task.status === 'running'"
          class="icon-button"
          @click="emit('cancel', task.id)"
          title="取消"
        >
          <I name="X" :size="14" />
        </button>
      </div>

      <div v-if="tasks.length === 0" class="task-empty">
        <I name="Inbox" :size="32" />
        <p>暂无任务</p>
      </div>
    </div>
  </div>
</template>

<style scoped>
.task-queue {
  display: flex;
  flex-direction: column;
  gap: 12px;
  background: var(--surface);
  border: 1px solid var(--border-light);
  border-radius: 12px;
  padding: 16px;
}

.task-queue.compact {
  padding: 12px;
  gap: 10px;
}

.task-queue-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.task-queue-stats {
  display: flex;
  align-items: center;
  gap: 16px;
  flex-wrap: wrap;
}

.stat {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: var(--app-font-size-sm);
  color: var(--text-muted);
}

.stat.info {
  color: var(--info);
}

.stat.success {
  color: var(--success);
}

.stat.error {
  color: var(--error);
}

.task-progress {
  display: flex;
  align-items: center;
  gap: 12px;
}

.progress-bar {
  flex: 1;
  height: 6px;
  background: rgba(255, 255, 255, 0.05);
  border-radius: 3px;
  overflow: hidden;
}

.progress-fill {
  height: 100%;
  background: linear-gradient(90deg, #9657ff, #3659ff);
  border-radius: 3px;
  transition: width 0.3s ease;
}

.progress-text {
  font-size: var(--app-font-size-xs);
  color: var(--text-muted);
  min-width: 36px;
  text-align: right;
  font-variant-numeric: tabular-nums;
}

.task-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
  max-height: 400px;
  overflow-y: auto;
}

.task-list.has-scroll {
  scrollbar-width: thin;
}

.task-item {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px;
  background: rgba(255, 255, 255, 0.02);
  border: 1px solid var(--border-light);
  border-radius: 8px;
  transition: all 0.2s ease;
}

.task-item.compact {
  padding: 8px;
  gap: 10px;
}

.task-item.running {
  border-color: var(--info-border);
  background: var(--info-bg);
}

.task-item.completed {
  border-color: var(--success-border);
  background: var(--success-bg);
}

.task-item.failed {
  border-color: var(--error-border);
  background: var(--error-bg);
}

.task-icon {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--text-muted);
}

.task-item.running .task-icon {
  color: var(--info);
}

.task-item.completed .task-icon {
  color: var(--success);
}

.task-item.failed .task-icon {
  color: var(--error);
}

.task-content {
  flex: 1;
  min-width: 0;
}

.task-id {
  font-size: var(--app-font-size-sm);
  color: var(--text-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.task-error {
  font-size: var(--app-font-size-xs);
  color: var(--error);
  margin-top: 4px;
  line-height: 1.4;
}

.task-status {
  flex-shrink: 0;
  font-size: var(--app-font-size-xs);
}

.task-status .muted {
  color: var(--text-muted);
}

.task-status .info {
  color: var(--info);
}

.task-status .success {
  color: var(--success);
}

.task-status .error {
  color: var(--error);
}

.task-actions {
  display: flex;
  gap: 4px;
}

.icon-button {
  padding: 6px;
  border: none;
  background: rgba(255, 255, 255, 0.05);
  color: var(--text-muted);
  border-radius: 4px;
  cursor: pointer;
  transition: all 0.15s ease;
}

.icon-button:hover {
  background: rgba(255, 255, 255, 0.1);
  color: var(--text-primary);
}

.task-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  padding: 40px 20px;
  color: var(--text-muted);
}

.task-empty p {
  font-size: var(--app-font-size-sm);
  margin: 0;
}

.spin {
  animation: spin 1s linear infinite;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}

/* 响应式 */
@media (max-width: 768px) {
  .task-queue-stats {
    gap: 12px;
  }

  .stat {
    font-size: var(--app-font-size-xs);
  }

  .task-list {
    max-height: 300px;
  }
}
</style>
