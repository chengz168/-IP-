<script setup>
import {inject,ref,watch,nextTick,onMounted,onBeforeUnmount,useId} from 'vue';
import I from './Icon.vue';
import {call} from '../api';
import {themeOptions} from '../themes.mjs';
const props=defineProps({page:String,view:String,open:Boolean});
const emit=defineEmits(['update:open']);
const {navigate,newTask,busy,workflowLocked,state,notify}=inject('studio');
const root=ref(null),trigger=ref(null),panel=ref(null),menuId=useId();
const themeOpen=ref(false),themeBusy=ref(false);
let focusLast=false,ownerDocument;
const groups=[
 {label:'创作',items:[['new','创作工作台','House'],['tasks','任务中心','List'],['old','旧工作流','FlaskConical']]},
 {label:'资源',items:[['voices','声音管理','Volume2'],['avatars','形象管理','User'],['assets','素材管理','FolderOpen']]},
 {label:'工作台',items:[['accounts','账号管理','Users'],['settings','设置','Settings'],['help','使用帮助','HelpCircle']]}
];
const selected=id=>['new','old'].includes(id)?props.page==='workflow'&&props.view===id:props.page===id;
function items(){return [...(panel.value?.querySelectorAll('[role="menuitem"]:not(:disabled)')||[])];}
function close(restoreFocus=false){
 emit('update:open',false);
 if(restoreFocus)trigger.value?.focus();
}
function openMenu(last=false){focusLast=last;emit('update:open',true);}
watch(()=>props.open,async open=>{
 if(!open)return;
 await nextTick();
 if(props.open){const buttons=items();(focusLast?buttons.at(-1):buttons[0])?.focus();}
 focusLast=false;
});
function moveFocus(event){
 const buttons=items(),index=buttons.indexOf(ownerDocument?.activeElement);
 const target=event.key==='Home'?0:event.key==='End'?buttons.length-1:
  event.key==='ArrowDown'?(index+1)%buttons.length:
  event.key==='ArrowUp'?(index-1+buttons.length)%buttons.length:null;
 if(target!==null){event.preventDefault();buttons[target]?.focus();}
}
function selectPage(id){close(true);navigate(id);}
function createTask(){if(busy.value||workflowLocked.value)return;close(true);newTask();}
function dismissOutside(event){if(!root.value?.contains(event.target)){if(props.open)close();themeOpen.value=false;}}
async function chooseTheme(id){
 if(themeBusy.value||state.value?.settings?.theme===id)return;
 themeBusy.value=true;
 try{
  const result=await call('saveAppearance',{theme:id});
  if(result?.theme)state.value.settings.theme=result.theme;
  themeOpen.value=false;
  notify('主题已切换为'+themeOptions.find(item=>item[0]===id)?.[1],'success');
 }catch(error){notify('主题切换失败：'+error.message,'error');}
 finally{themeBusy.value=false;}
}
onMounted(()=>{
 ownerDocument=root.value.ownerDocument;
 ownerDocument.addEventListener('pointerdown',dismissOutside,true);
 ownerDocument.addEventListener('focusin',dismissOutside);
});
onBeforeUnmount(()=>{
 ownerDocument?.removeEventListener('pointerdown',dismissOutside,true);
 ownerDocument?.removeEventListener('focusin',dismissOutside);
});
</script>
<template>
 <div ref="root" class="workspace-menu">
  <button ref="trigger" class="user-button" :class="{'menu-open':open}" aria-label="本地用户，工作台菜单" aria-haspopup="menu" :aria-expanded="open" :aria-controls="open?menuId:undefined" @click="open?close():openMenu()" @keydown.down.prevent="openMenu()" @keydown.up.prevent="openMenu(true)" @keydown.esc.stop.prevent="close(true)"><span class="avatar">L</span><span>本地用户</span><I name="ChevronDown" :size="15"/></button>
  <div class="theme-switcher" @keydown.esc.stop.prevent="themeOpen=false">
   <button class="theme-switch-button" :aria-expanded="themeOpen" aria-haspopup="listbox" aria-label="切换界面主题" title="切换界面主题" @click="themeOpen=!themeOpen"><I name="Palette" :size="17"/><span>{{themeOptions.find(item=>item[0]===state?.settings?.theme)?.[1]||'主题'}}</span><I name="ChevronDown" :size="14"/></button>
   <div v-if="themeOpen" class="theme-switch-panel" role="listbox" aria-label="界面主题">
    <button v-for="[id,label,description] in themeOptions" :key="id" role="option" :aria-selected="state?.settings?.theme===id" :class="{selected:state?.settings?.theme===id}" :disabled="themeBusy" @click="chooseTheme(id)"><span class="theme-swatch" :data-theme-swatch="id"></span><span class="theme-option-copy"><strong>{{label}}</strong><small>{{description}}</small></span><I v-if="state?.settings?.theme===id" name="Check" :size="15"/></button>
   </div>
  </div>
  <nav v-if="open" :id="menuId" ref="panel" class="workspace-menu-panel" role="menu" aria-label="工作台导航" @keydown="moveFocus" @keydown.esc.stop.prevent="close(true)">
   <button class="primary workspace-new" role="menuitem" tabindex="-1" :disabled="!!busy||workflowLocked" @click="createTask"><I name="Plus" :size="17"/>新建创作</button>
   <section v-for="group in groups" :key="group.label" class="workspace-nav-group" role="group" :aria-label="group.label">
    <h2 aria-hidden="true">{{group.label}}</h2>
    <button v-for="[id,label,icon] in group.items" :key="id" role="menuitem" tabindex="-1" :class="{selected:selected(id)}" :aria-current="selected(id)?'page':undefined" @click="selectPage(id)"><I :name="icon" :size="18"/><span>{{label}}</span><I v-if="selected(id)" class="workspace-current-icon" name="Check" :size="16"/></button>
   </section>
   <div class="workspace-nav-footer" role="presentation"><span class="workspace-local-dot"></span>本地创作工作台<small>Ctrl + S 保存</small></div>
  </nav>
 </div>
</template>
