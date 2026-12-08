<script setup>
import {ref, computed, watch, onMounted, onUnmounted, provide} from 'vue';
import I from './components/Icon.vue';
import Modal from './components/Modal.vue';
import StepNavigation from './components/StepNavigation.vue';
import SideNavigation from './components/SideNavigation.vue';
import GlassCard from './components/GlassCard.vue';
import GradientButton from './components/GradientButton.vue';
import Workflow from './views/Workflow.vue';
import LegacyWorkflow from './views/LegacyWorkflow.vue';
import Resources from './views/Resources.vue';
import SettingsView from './views/SettingsView.vue';
import TaskCenter from './views/TaskCenter.vue';
import {call, pickFiles} from './api';
import OperationStatus from './components/OperationStatus.vue';
import LocalEnvironment from './components/LocalEnvironment.vue';
import ActivationDialog from './components/ActivationDialog.vue';
import FirstRunWizard from './components/FirstRunWizard.vue';
import EnhancedToast from './components/EnhancedToast.vue';
import {environmentItems, environmentCanCreate, releaseMessage} from './release-ui.mjs';
import {localEnvironmentSummary, localEnvironmentBusy} from './local-environment-ui.mjs';
import {applyTypography} from './typography.mjs';
import {workflowView} from '../server/workflow-view.mjs';
import {copySourceChanged} from '../server/copy-confirmation.mjs';
import {useNotification} from './composables/use-notification.js';
import {useGlobalShortcuts} from './composables/use-keyboard-shortcuts.js';
import {formatError, AppError, ErrorCodes} from './utils/error-handler.js';

// 状态管理
const state = ref(null);
const draft = ref(null);
const page = ref('workflow');
const view = ref('new');
const busy = ref('');
const dialog = ref(null);
const saveState = ref('已保存');
const currentStep = ref(0);

// 主题管理
const theme = ref(localStorage.getItem('app-theme') || 'dark');

const toggleTheme = () => {
  theme.value = theme.value === 'dark' ? 'light' : 'dark';
  localStorage.setItem('app-theme', theme.value);
};

// 通知系统
const {toast, notify: notifyEnhanced, success: notifySuccess, error: notifyError, warning: notifyWarning, progress: notifyProgress, dismiss: dismissToast, dismissTransient} = useNotification();

const desktop = window.studio;
const environmentDialog = ref(false);
const environmentReport = ref(null);
const environmentChecking = ref(false);
const environmentError = ref('');
const wizardAccepted = ref(false);

const activated = computed(() => state.value?.license?.activated === true);
const creationReady = computed(() => activated.value && environmentCanCreate(environmentReport.value));

// 步骤配置
const steps = [
  {id: 0, name: '学习对标', icon: 'BookOpen'},
  {id: 1, name: '改写文案', icon: 'Edit3'},
  {id: 2, name: '声音生成', icon: 'Volume2'},
  {id: 3, name: '视频生成', icon: 'Video'},
  {id: 4, name: '网感剪辑', icon: 'Scissors'},
  {id: 5, name: '标题封面', icon: 'Image'},
  {id: 6, name: '一键发布', icon: 'Send'}
];

// 步骤导航
const handleStepNavigate = async (stepIndex) => {
  if (busy.value || workflowLocked.value) {
    notify('当前操作进行中，请稍候');
    return;
  }

  currentStep.value = stepIndex;
  if (draft.value) {
    draft.value.step = stepIndex;
  }
  await save();
};

// 页面导航
const handlePageNavigate = async (item) => {
  if (busy.value) {
    notify('当前操作进行中，请稍候');
    return;
  }

  await save();

  if (item.view) {
    view.value = item.view;
    page.value = item.page;
  } else {
    page.value = item.page;
  }

  // 资源管理页面需要刷新
  if (['voices', 'avatars', 'assets', 'tasks', 'accounts'].includes(item.page)) {
    await refresh();
  }
};

// 工作流相关
const currentWorkflow = computed(() => {
  const job = state.value?.workflowJobs?.find(job => job.draftId === draft.value?.id);
  if (!job) return null;
  const summary = state.value.taskSummaries?.find(task => task.id === draft.value.id);
  const saved = state.value.drafts.find(task => task.id === draft.value.id);
  const available = (id, type) => {
    if (!id) return false;
    const stage = type === 'image' ? summary?.stages[5] : summary?.stages[4];
    const savedId = type === 'image' ? saved?.cover.assetId : saved?.edit.resultId;
    if (id === savedId) return !!stage?.available;
    return state.value.assets.some(asset => asset.id === id && asset.type === type && asset.size > 0);
  };
  return {...job, view: workflowView(job, draft.value, {available, unsettled: summary?.unknownRuns.length ? 'unknown' : summary?.activeRun ? 'running' : ''})};
});

const workflowLocked = computed(() => ['queued', 'running', 'stopping'].includes(currentWorkflow.value?.status));

// 环境检查
let environmentCheckedAt = 0;
let environmentRequest = 0;

async function checkEnvironment(start = false) {
  if (!activated.value || environmentChecking.value) return;
  const request = ++environmentRequest;
  environmentChecking.value = true;
  environmentError.value = '';
  try {
    if (start) {
      await call('ensureLocalEnvironment');
      await refresh();
    }
    const report = await call('environmentStatus');
    if (request !== environmentRequest || !activated.value) return;
    environmentReport.value = report;
    environmentCheckedAt = Date.now();
  } catch (error) {
    environmentReport.value = null;
    environmentError.value = releaseMessage(error, '环境检查未能完成，请重试或前往设置核对配置。');
    environmentCheckedAt = Date.now();
  } finally {
    if (request === environmentRequest) environmentChecking.value = false;
  }
}

// 草稿管理
const draftFlushers = new Set();
function registerDraftFlusher(flush) {
  draftFlushers.add(flush);
  return () => draftFlushers.delete(flush);
}

const pageLeaveGuards = new Set();
function registerPageLeaveGuard(guard) {
  pageLeaveGuards.add(guard);
  return () => pageLeaveGuards.delete(guard);
}

let saveTimer;
let pollTimer;
let refreshRequestVersion = 0;
let chain = Promise.resolve();
let lastSaved = '';
const core = d => JSON.stringify(d ? {...d, updatedAt: undefined} : null);

// 统一通知函数
function notify(message, type = 'info') {
  if (type === 'success') notifySuccess(message);
  else if (type === 'error') notifyError(message);
  else if (type === 'warning') notifyWarning(message);
  else notifyEnhanced(message, type);
}

// 刷新状态
async function refresh(replace = false, options = {}) {
  const requestVersion = ++refreshRequestVersion;
  try {
    const data = await call('state');
    if (requestVersion !== refreshRequestVersion) return;
    state.value = data;

    if (data.license?.activated === false) {
      clearTimeout(saveTimer);
      draft.value = null;
      lastSaved = core(null);
      dialog.value = null;
      environmentReport.value = null;
      return data;
    }

    if (replace || !draft.value || core(draft.value) === lastSaved) {
      const id = options.expectedId ?? (replace ? data.currentId : draft.value?.id || data.currentId);
      draft.value = structuredClone(data.drafts.find(d => d.id === id));
      lastSaved = core(draft.value);
      if (draft.value?.step !== undefined) {
        currentStep.value = draft.value.step;
      }
    }
    return data;
  } catch (error) {
    notifyError('刷新失败: ' + error.message);
  }
}

// 保存草稿
async function save() {
  if (state.value?.license?.activated === false) return;
  for (const flush of [...draftFlushers]) await flush();
  clearTimeout(saveTimer);
  if (!draft.value) return;
  const snapshot = JSON.parse(JSON.stringify(draft.value));
  if (core(snapshot) === lastSaved) return;
  saveState.value = '保存中…';
  const job = chain.then(async () => {
    const saved = await call('saveDraft', snapshot);
    if (draft.value?.id === saved.id && core(draft.value) === core(snapshot)) {
      lastSaved = core(saved);
      draft.value = saved;
    }
    saveState.value = '已保存';
  });
  chain = job.catch(e => {
    saveState.value = '保存失败';
    notify(e.message, 'error');
  });
  await job;
}

// 自动保存
watch(() => core(draft.value), value => {
  if (!draft.value || value === lastSaved) return;
  clearTimeout(saveTimer);
  saveState.value = '待保存';
  saveTimer = setTimeout(() => save().catch(() => {}), 500);
});

// 操作封装
async function act(label, fn) {
  if (workflowLocked.value) {
    notify('自动流程正在执行，请先停止后手动生成');
    return;
  }
  if (busy.value) {
    notify('当前操作尚未结束，请稍候');
    return;
  }
  busy.value = label;
  try {
    await save();
    const result = await fn();
    await refresh();
    return result;
  } catch (e) {
    await refresh().catch(() => {});
    notify(e.message, 'error');
    return undefined;
  } finally {
    busy.value = '';
  }
}

// 任务管理
async function newTask() {
  if (busy.value) {
    notify('请等待当前任务完成');
    return;
  }
  await save();
  await call('newDraft');
  await refresh(true);
  page.value = 'workflow';
  currentStep.value = 0;
  notify('已创建新任务', 'success');
}

async function selectTask(id) {
  await save();
  await call('selectDraft', {id});
  await refresh(true);
  page.value = 'workflow';
}

// 工作流控制
const activeRecognition = computed(() => state.value?.runs.find(run => run.status === 'running' && ['extract', 'transcribe', 'subtitle-auxiliary', 'rewrite', 'speech', 'avatar', 'render'].includes(run.type)));

const stopping = ref(false);
const stopRequestedId = ref('');
const stopPending = computed(() => stopping.value || !!activeRecognition.value && (stopRequestedId.value === activeRecognition.value.id || !!activeRecognition.value.cancelRequestedAt));

async function stopRecognition() {
  if (!activeRecognition.value || stopPending.value) return;
  const id = activeRecognition.value.id;
  stopping.value = true;
  stopRequestedId.value = id;
  try {
    await call('cancelRun', {id});
    await refresh();
  } catch (e) {
    stopRequestedId.value = '';
    notifyError(e.message);
  } finally {
    stopping.value = false;
  }
}

async function startWorkflow(mode = draft.value.mode || 'auto', expectedId = draft.value.id) {
  if (busy.value || workflowLocked.value) return;
  try {
    await save();
    if (draft.value.id !== expectedId) {
      notify('任务已变化，未启动其他任务的自动流程');
      return;
    }
    await call('startWorkflow', {id: expectedId, mode});
    await refresh(true);
    notifySuccess(mode === 'background' ? '已创建后台任务，可继续查看其他页面' : '已启动自动串行处理');
  } catch (error) {
    notifyError(String(error.message).replace(/^Error invoking remote method '[^']+': (?:Error: )?/u, ''));
  }
}

async function stopWorkflow() {
  if (!currentWorkflow.value) return;
  try {
    await call('stopWorkflow', {jobId: currentWorkflow.value.id});
    await refresh();
    notify('已请求停止流程，远程结果仍按实际状态保留');
  } catch (error) {
    notifyError(error.message);
  }
}

// 导入资源
async function importAssets(kind) {
  try {
    const assets = await pickFiles(kind);
    if (assets.length) {
      await refresh();
      notify('已导入 ' + assets.length + ' 个文件', 'success');
    }
    return assets;
  } catch (e) {
    notify(e.message, 'error');
    return [];
  }
}

function showDialog(title, message) {
  dialog.value = {title, message};
}

// 快捷键
const shortcuts = useGlobalShortcuts();
onMounted(() => {
  shortcuts.register('ctrl+s', () => save().catch(() => {}));
  shortcuts.register('ctrl+n', () => newTask());
  shortcuts.register('ctrl+,', () => handlePageNavigate({page: 'settings'}));
  shortcuts.register('esc', () => {
    if (dialog.value) dialog.value = null;
  });
});

onUnmounted(() => {
  shortcuts.destroy();
});

// 提供给子组件
provide('studio', {
  registerPageLeaveGuard,
  registerDraftFlusher,
  currentWorkflow,
  workflowLocked,
  startWorkflow,
  stopWorkflow,
  activeRecognition,
  stopPending,
  stopRecognition,
  state,
  draft,
  busy,
  notify,
  dismissTransient,
  act,
  refresh,
  save,
  importAssets,
  showDialog,
  selectTask,
  newTask,
  navigate: handlePageNavigate,
  stepNames: steps.map(s => s.name),
  checkEnvironment,
  licenseActivated: (info) => {
    if (state.value) state.value.license = info;
    wizardAccepted.value = false;
    environmentReport.value = null;
    refresh(true).then(() => checkEnvironment()).catch(error => notify(releaseMessage(error, '激活后读取工作台失败，请重新读取。'), 'error'));
  }
});

// 初始化
onMounted(async () => {
  try {
    await refresh(true);
    view.value = state.value.settings?.view || 'new';
    if (draft.value?.step !== undefined) {
      currentStep.value = draft.value.step;
    }
    if (activated.value) {
      await checkEnvironment();
      try {
        wizardAccepted.value = creationReady.value && window.localStorage?.getItem('super-ip.environment-wizard.v1') === 'accepted';
      } catch {}
    }
  } catch (e) {
    notifyError(releaseMessage(e, '工作台读取失败，请重新读取。'));
  }

  // 轮询
  pollTimer = setInterval(() => {
    if (activated.value && !environmentChecking.value && Date.now() - environmentCheckedAt >= 30000) checkEnvironment();
    if (localEnvironmentBusy(state.value?.localEnvironment) || busy.value || activeRecognition.value || state.value?.workflowJobs?.some(job => ['queued', 'running', 'stopping'].includes(job.status))) {
      refresh().catch(() => {});
    }
  }, 2000);
});

onUnmounted(() => {
  clearInterval(pollTimer);
  clearTimeout(saveTimer);
});

// 关闭窗口
async function closeWindow() {
  await save();
  desktop?.window('close');
}
</script>

<template>
  <div
    class="app app-redesigned"
    :data-size="state?.settings?.fontSize || 'comfortable'"
    :data-theme="theme"
  >
    <!-- 标题栏 -->
    <header class="titlebar titlebar-redesigned">
      <div class="titlebar-brand">
        <div class="titlebar-brand-icon">
          <I name="Play" :size="20" />
        </div>
        <strong>轻语IP</strong>
      </div>

      <div v-if="activated && draft" class="titlebar-task-name">
        <input
          :value="draft.name || '未命名任务'"
          @blur="e => { draft.name = e.target.value; save(); }"
          placeholder="任务名称"
        />
      </div>

      <div class="titlebar-spacer" style="flex: 1" />

      <div v-if="activated" class="titlebar-actions">
        <button
          class="theme-toggle"
          :title="theme === 'dark' ? '切换到浅色模式' : '切换到深色模式'"
          @click="toggleTheme"
        >
          <I :name="theme === 'dark' ? 'Sun' : 'Moon'" :size="16" />
        </button>

        <button
          class="titlebar-environment-status"
          :title="localEnvironmentSummary(state.localEnvironment)"
          @click="environmentDialog = true"
        >
          <I
            :name="localEnvironmentBusy(state.localEnvironment) ? 'LoaderCircle' : 'Monitor'"
            :class="{spin: localEnvironmentBusy(state.localEnvironment)}"
            :size="16"
          />
          <span>{{ localEnvironmentSummary(state.localEnvironment) }}</span>
        </button>

        <button class="titlebar-user-menu">
          <div class="titlebar-user-avatar">L</div>
          <span>本地用户</span>
          <I name="ChevronDown" :size="14" />
        </button>
      </div>

      <div class="titlebar-window-controls">
        <button aria-label="最小化" @click="desktop?.window('minimize')">
          <I name="Minus" :size="16" />
        </button>
        <button aria-label="最大化" @click="desktop?.window('maximize')">
          <I name="Square" :size="14" />
        </button>
        <button class="close" aria-label="关闭" @click="closeWindow">
          <I name="X" :size="16" />
        </button>
      </div>
    </header>

    <!-- 步骤导航 (仅在工作流页面显示) -->
    <StepNavigation
      v-if="activated && page === 'workflow'"
      :current-step="currentStep"
      :steps="steps"
      @navigate="handleStepNavigate"
    />

    <!-- 主内容区 -->
    <div class="app-main-container">
      <!-- 未激活：显示激活对话框 -->
      <div v-if="state && !activated" class="release-screen">
        <ActivationDialog :license="state.license" @activated="licenseActivated" />
      </div>

      <!-- 已激活：主界面 -->
      <template v-else-if="activated && state && draft">
        <div class="app-with-side-nav">
          <!-- 左侧导航 -->
          <SideNavigation
            :current-page="page"
            :current-view="view"
            @navigate="handlePageNavigate"
          />

          <!-- 内容区域 -->
          <div class="app-content-area">
            <!-- 首次运行向导 -->
            <FirstRunWizard
              v-if="!wizardAccepted"
              :report="environmentReport"
              :busy="environmentChecking"
              :error="environmentError"
              @check="checkEnvironment()"
              @start="checkEnvironment(true)"
              @settings="handlePageNavigate({page: 'settings'})"
              @complete="wizardAccepted = true"
            />

            <!-- 工作流页面 -->
            <Workflow
              v-else-if="page === 'workflow' && view === 'new'"
              :view="view"
              :current-step="currentStep"
            />

            <LegacyWorkflow
              v-else-if="page === 'workflow'"
            />

            <!-- 设置页面 -->
            <SettingsView v-else-if="page === 'settings'" />

            <!-- 任务中心 -->
            <TaskCenter v-else-if="page === 'tasks'" />

            <!-- 帮助页面 -->
            <div v-else-if="page === 'help'" class="three-column-layout">
              <div class="main-content-column">
                <GlassCard>
                  <h1>使用帮助</h1>
                  <p>从文案到视频，按步骤完成创作</p>
                  <GradientButton variant="primary" @click="handlePageNavigate({page: 'settings'})">
                    配置模型与工具
                  </GradientButton>
                </GlassCard>
              </div>
            </div>

            <!-- 资源管理页面 -->
            <Resources v-else :page="page" />
          </div>
        </div>
      </template>

      <!-- 加载中 -->
      <div v-else class="loading-container">
        <div class="loading-spinner-large" />
        <p class="loading-text">正在读取本地工作台…</p>
        <GradientButton variant="ghost" @click="refresh(true).catch(e => notifyError(e.message))">
          重新读取
        </GradientButton>
      </div>
    </div>

    <!-- 通知 -->
    <EnhancedToast
      v-if="toast"
      :message="toast.message"
      :type="toast.type"
      :icon="toast.icon"
      :persistent="toast.persistent"
      :actions="toast.actions"
      :progress="toast.progress"
      @close="dismissToast"
      @action="(action) => action.handler && action.handler()"
    />

    <!-- 对话框 -->
    <Modal v-if="activated && dialog" :title="dialog.title" @close="dialog = null">
      <p class="dialog-message">{{ dialog.message }}</p>
      <template #footer>
        <GradientButton variant="primary" @click="dialog = null">知道了</GradientButton>
      </template>
    </Modal>

    <!-- 环境对话框 -->
    <Modal v-if="activated && environmentDialog" title="本地运行环境" wide @close="environmentDialog = false">
      <LocalEnvironment />
      <template #footer>
        <GradientButton variant="ghost" @click="environmentDialog = false">关闭</GradientButton>
      </template>
    </Modal>

    <!-- 操作状态指示 -->
    <OperationStatus v-if="activated && !wizardAccepted" />
  </div>
</template>

<style>
/* 导入设计系统样式 */
@import './redesign-variables.css';
@import './redesign-animations.css';
@import './redesign-layout.css';

/* 保持现有样式兼容 */
@import './modern-design.css';
@import './style.css';
</style>
