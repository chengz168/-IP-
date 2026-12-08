import {createApp} from 'vue';
import AppRedesigned from './AppRedesigned.vue';

// 重设计样式系统（优先加载）
import './redesign-variables.css';
import './redesign-animations.css';
import './redesign-layout.css';

// 保留兼容的原有样式
import './modern-design.css';
import './style.css';
import './enhanced-responsive.css';
import './enhanced-theme.css';
import './enhanced-animations.css';
import './legacy.css';
import './resources.css';
import './layout.css';
import './cover.css';
import './task-center.css';
import './typography.css';

// 创建并挂载应用
createApp(AppRedesigned).mount('#app');

// 功能模块样式
import './workflow-jobs.css';
import './alignment.css';
import './title.css';
import './brain.css';
import './copy-studio.css';
import './materials.css';
import './video.css';
import './voice.css';
import './prompts.css';
import './recording.css';
import './edit-preview.css';
import './namecard.css';
import './bgm.css';
import './product-studio.css';
