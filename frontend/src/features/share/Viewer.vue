<template>
  <header><strong>2FAuth Worker　<span>账号分享</span></strong><b>只读访问</b></header>
  <main v-if="data">
    <section class="banner">
      <div>分享剩余时间<strong>{{ remaining }}</strong></div>
      <div>到期时间（北京时间）<strong>{{ beijing(data.expires) }}</strong></div>
      <div>访问次数<strong>{{ data.visits }} / {{ data.quota || '不限' }} 次</strong></div>
    </section>
    <div class="bar"><h2>分享的账号 <b>{{ filtered.length }}</b></h2>
      <input v-if="data.cards.some(c=>c.account)" type="search" placeholder="搜索邮箱地址" v-model="query">
    </div>
    <div class="grid">
      <article v-for="(card,i) in filtered" :key="i">
        <strong>{{ card.account || '卡片 '+(i+1) }}</strong>
        <p v-if="'expiry' in card">会员到期　{{ card.expiry || '未填写' }}</p>
        <p v-if="card.categories"><b v-for="name in card.categories" :key="name">{{ name }}</b>{{card.categories.length?'':'未分类'}}</p>
      </article>
    </div>
    <p v-if="!filtered.length">没有可显示的卡片</p>
    <footer>连续 5 分钟无操作，页面将自动锁定</footer>
  </main>
  <form v-else @submit.prevent="load('open')">
    <h2>{{ mode?'访问分享':'账号分享' }}</h2>
    <p v-if="message" role="status">{{ message }}</p>
    <input v-if="mode==='password'" v-model="password" type="password" maxlength="128" required autocomplete="off" placeholder="请输入分享访问密码">
    <p v-if="mode==='user'"><a href="/login" target="_blank" rel="noopener noreferrer">登录网站</a> 后返回此页验证</p>
    <template v-if="mode">
      <p>成功访问将记录时间、IP 地址、设备和浏览器。连续 5 分钟无操作将自动锁定。</p>
      <button :disabled="busy">{{ busy?'验证中…':'查看分享' }}</button>
    </template>
    <button v-else-if="!busy" type="button" @click="load('check')">重新检查</button>
  </form>
</template>
<script setup>
import {ref,computed,onMounted,onUnmounted} from 'vue'
import {beijing} from './common'
const id=location.hash.slice(1)
const data=ref(null),mode=ref(''),query=ref(''),password=ref(''),message=ref('正在检查链接…'),busy=ref(false)
const now=ref(Date.now())
let skew=0,lastCheck=0,activity=false,clock,sequence=0
const filtered=computed(()=>data.value.cards.filter(c=>!query.value.trim()||c.account?.toLowerCase().includes(query.value.trim().toLowerCase())))
const remaining=computed(()=>{
  const s=Math.max(0,Math.ceil((data.value.expires-now.value)/1000))
  return [Math.floor(s/3600),Math.floor(s/60)%60,s%60].map(n=>String(n).padStart(2,'0')).join(':')
})
function clear(text){
  data.value=null
  query.value=password.value=''
  activity=false
  message.value=text
}
async function load(op){
  if(busy.value)return
  busy.value=true
  const seq=++sequence
  try{
    const res=await fetch('/api/share/'+op,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id,password:op==='open'?password.value:undefined}),cache:'no-store',signal:AbortSignal.timeout(10000)})
    const result=await res.json()
    if(seq!==sequence)return
    mode.value=result.mode||''
    if(!res.ok||!result.cards){
      clear(res.status===429?'尝试次数过多，请稍后再试':result.error||(result.mode?'':'暂时无法访问'))
      return
    }
    skew=result.now-Date.now()
    now.value=result.now
    data.value=result
    password.value=''
  }catch{if(seq===sequence){mode.value='';clear('网络连接中断，请重新检查')}}
  finally{if(seq===sequence){lastCheck=Date.now();busy.value=false}}
}
function tick(){
  now.value=Date.now()+skew
  if(!data.value)return
  if(now.value>=Math.min(data.value.lockAt,data.value.expires)){
    ++sequence
    busy.value=false
    clear('访问已锁定，请重新验证')
    load('check')
  }else if(!busy.value&&!document.hidden&&(Date.now()-lastCheck>=5000 || activity&&Date.now()-lastCheck>=1500)){
    const op=activity?'touch':'check'
    activity=false
    load(op)
  }
}
function interact(e){if(data.value&&e.isTrusted)activity=true}
function resume(){if(!document.hidden){lastCheck=0;tick()}}
function leave(){++sequence;busy.value=false;clear('正在检查链接…')}
function restore(e){if(e.persisted)load('check')}
const events=['pointerdown','keydown','wheel','touchstart','pointermove']
onMounted(()=>{
  load('check')
  clock=setInterval(tick,500)
  events.forEach(e=>window.addEventListener(e,interact,{passive:true}))
  document.addEventListener('visibilitychange',resume)
  window.addEventListener('pagehide',leave)
  window.addEventListener('pageshow',restore)
  window.addEventListener('hashchange',()=>location.reload())
})
onUnmounted(()=>{clearInterval(clock);events.forEach(e=>window.removeEventListener(e,interact));document.removeEventListener('visibilitychange',resume);window.removeEventListener('pagehide',leave);window.removeEventListener('pageshow',restore)})
</script>
<style>
*{box-sizing:border-box}
body{margin:0;background:#f4f7fc;font:15px/1.6 system-ui,sans-serif;color:#242d3c}
header,.bar,.banner{display:flex;align-items:center;justify-content:space-between;gap:16px;flex-wrap:wrap}
header{padding:17px 5%;background:white;border-bottom:1px solid #e7ecf3;font-size:18px}
header span{font-weight:500;color:#52627b}
main{width:min(90%,1180px);margin:32px auto}
.banner{background:#e5f0ff;border:1px solid #c8dfff;border-radius:15px;padding:22px 5%}
.banner strong{display:block;font-size:22px;font-variant-numeric:tabular-nums}
.banner div:first-child strong,article strong,a{color:#1665df}
.bar{margin:26px 0 16px}
h2{font-size:20px;margin:0}
input,button{font:inherit;border:1px solid #d6dfec;border-radius:8px;padding:9px 16px;width:min(100%,380px)}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,300px),1fr));gap:18px}
article,form{background:white;border:1px solid #e3eaf3;border-radius:14px;padding:24px;box-shadow:0 6px 18px #20387108;overflow-wrap:anywhere}
article strong{font-size:19px}
b{font-size:14px;color:#1665df;background:#e8f2ff;border-radius:8px;padding:4px 9px;margin-right:5px}
footer,p{color:#63728a;font-size:14px}
footer{text-align:center;margin-top:26px}
form{width:min(92%,410px);margin:12vh auto}
button{background:#1469ea;color:white;cursor:pointer;margin-top:10px}
button:disabled{opacity:.6}
</style>
