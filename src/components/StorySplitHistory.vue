<script setup>
import {computed,ref} from 'vue';
import Modal from './Modal.vue';
import {mediaUrl} from '../api';

const props=defineProps({entries:{type:Array,required:true},assets:{type:Array,required:true}});
const emit=defineEmits(['close']);
const versionId=ref(''),episodeId=ref('');
const version=computed(()=>props.entries.find(item=>item.id===versionId.value)||props.entries[0]);
const episode=computed(()=>version.value?.episodes.find(item=>item.id===episodeId.value)||version.value?.episodes[0]);
const materials=computed(()=>new Map(props.assets.map(asset=>[asset.id,asset])));
const dateLabel=at=>at?new Date(at).toLocaleString('zh-CN'):'时间未记录';
function sources(candidates,selectedId,type){
  const ids=new Set([selectedId,...candidates.map(candidate=>candidate.id)].filter(Boolean));
  return [...ids].map(id=>({id,selected:id===selectedId,available:materials.value.get(id)?.type===type}));
}
</script>

<template>
  <Modal title="分镜版本历史" wide variant="story-split-history" @close="emit('close')">
    <p class="story-help">查看重拆前保存的分集、镜头和素材。历史仅供对照。</p>
    <template v-if="version">
      <div class="story-history-fields">
        <label>历史版本<select :value="version.id" aria-label="历史版本" @change="versionId=$event.target.value;episodeId=''">
          <option v-for="entry in entries" :key="entry.id" :value="entry.id">{{entry.label}} · {{dateLabel(entry.at)}}</option>
        </select></label>
        <label>历史分集<select :value="episode?.id" aria-label="历史分集" @change="episodeId=$event.target.value">
          <option v-for="item in version.episodes" :key="item.id" :value="item.id">第 {{item.number}} 集 · {{item.title}}</option>
        </select></label>
      </div>
      <template v-if="episode">
        <p class="story-history-text">{{episode.text}}</p>
        <details v-if="episode.resultId||episode.results?.length">
          <summary>历史成片</summary>
          <div class="story-history-media">
            <div v-for="item in sources(episode.results||[],episode.resultId,'video')" :key="item.id">
              <video v-if="item.available" :src="mediaUrl(item.id)" controls preload="none" aria-label="历史成片"/>
              <small v-else>成片素材已不可用</small>
            </div>
          </div>
        </details>
        <details v-for="(shot,index) in episode.shots" :key="`${version.id}:${shot.id}`">
          <summary>镜头 {{index+1}} · {{shot.duration}} 秒 · {{shot.visual||shot.text||'未命名'}}</summary>
          <p v-if="shot.text" class="story-history-text">{{shot.text}}</p>
          <p v-if="shot.action">{{shot.action}}</p>
          <div class="story-history-media">
            <div v-for="item in sources(shot.images||[],shot.selectedImageId,'image')" :key="'image-'+item.id">
              <small>{{item.selected?'当时选用的图片':'图片候选'}}</small>
              <img v-if="item.available" :src="mediaUrl(item.id)" alt="历史镜头图片" loading="lazy"/>
              <small v-else>素材已不可用</small>
            </div>
            <div v-for="item in sources(shot.videos||[],shot.selectedVideoId,'video')" :key="'video-'+item.id">
              <small>{{item.selected?'当时选用的视频':'视频候选'}}</small>
              <video v-if="item.available" :src="mediaUrl(item.id)" controls preload="none" aria-label="历史镜头视频"/>
              <small v-else>素材已不可用</small>
            </div>
          </div>
        </details>
        <p v-if="!episode.shots.length" class="story-help">此版本尚未拆分镜头。</p>
      </template>
    </template>
    <p v-else class="story-help">暂无分镜历史。</p>
    <template #footer><button @click="emit('close')">关闭</button></template>
  </Modal>
</template>

<style scoped>
.story-history-fields,.story-history-media{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,220px),1fr));gap:12px;margin:12px 0}
.story-history-fields label,.story-history-media>div{display:grid;gap:6px;min-width:0;align-content:start}
.story-history-fields select{width:100%;min-width:0}
.story-history-text{white-space:pre-wrap}
.story-history-text,summary{overflow-wrap:anywhere}
details{margin-top:8px;padding:10px 12px;border:1px solid var(--border);border-radius:8px}
summary{cursor:pointer}
.story-history-media :is(img,video){width:100%;max-height:280px;object-fit:contain}
</style>
