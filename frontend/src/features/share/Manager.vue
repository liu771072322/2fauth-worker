<template>
  <section class="shares">
    <header><h2>分享管理</h2><div><el-button @click="edit(null,true)">默认分享设置</el-button><el-button type="primary" @click="edit()">＋ 创建分享</el-button></div></header>
    <div class="panel">
      <header>
        <nav><button v-for="s in statuses" :key="s" :class="{selected:s===tab}" @click="tab=s">{{ s }} {{ links.filter(l=>s==='全部'||status(l)===s).length }}</button></nav>
        <el-input v-model="query" clearable placeholder="搜索分享名称" style="width:210px"/>
      </header>
      <el-table :data="filtered.slice((page-1)*10,page*10)" v-loading="loading" empty-text="暂无分享">
        <el-table-column label="分享名称" prop="name" min-width="135" show-overflow-tooltip/>
        <el-table-column label="卡片数量" width="90"><template #default="{row}">{{ row.ids.filter(id=>cardIds.has(id)).length }} 张</template></el-table-column>
        <el-table-column label="访问方式" width="106"><template #default="{row}">{{ modes[row.mode] }}</template></el-table-column>
        <el-table-column label="到期时间（北京时间）" min-width="172"><template #default="{row}">
          {{ beijing(row.expires) }}
          <div v-if="status(row)==='分享中'" style="font-size:12px;color:var(--el-text-color-secondary)">剩余 {{ duration(row.expires-now) }}</div>
        </template></el-table-column>
        <el-table-column label="访问次数" width="106"><template #default="{row}">{{ row.visits }} / {{ row.quota || '不限' }}</template></el-table-column>
        <el-table-column label="状态" width="118"><template #default="{row}"><el-tag :type="colors[status(row)]">{{ status(row) }}</el-tag></template></el-table-column>
        <el-table-column label="操作" fixed="right" width="88"><template #default="{row}">
          <el-dropdown trigger="click" @command="act(row,$event)">
            <el-button link type="primary">管理 ⌄</el-button>
            <template #dropdown><el-dropdown-menu>
              <el-dropdown-item command="copy" :disabled="row.state==='cancelled'">复制链接</el-dropdown-item>
              <el-dropdown-item command="edit" :disabled="row.state==='cancelled'">编辑分享</el-dropdown-item>
              <el-dropdown-item command="cards" :disabled="row.state==='cancelled'">管理卡片</el-dropdown-item>
              <el-dropdown-item command="logs">访问记录</el-dropdown-item>
              <template v-if="row.state!=='cancelled'">
                <el-dropdown-item :command="row.state==='paused'?'active':'paused'">{{ row.state==='paused'?'恢复分享':'暂停分享' }}</el-dropdown-item>
                <el-dropdown-item command="cancelled" divided style="color:var(--el-color-danger)">取消分享</el-dropdown-item>
              </template>
              <el-dropdown-item command="delete" style="color:var(--el-color-danger)">删除记录</el-dropdown-item>
            </el-dropdown-menu></template>
          </el-dropdown>
        </template></el-table-column>
      </el-table>
      <el-pagination v-model:current-page="page" :total="filtered.length" layout="total,prev,pager,next" hide-on-single-page/>
    </div>
    <el-dialog v-model="show" :title="title" width="min(94vw,540px)" append-to-body :close-on-click-modal="false" @closed="form.password=''">
      <el-form label-position="top" @submit.prevent>
        <el-form-item v-if="!form.defaults" label="分享卡片" required>
          <el-select v-model="form.ids" multiple filterable collapse-tags collapse-tags-tooltip placeholder="搜索或选择账号">
            <el-option v-for="c in cards" :key="c.id" :label="c.account" :value="c.id"/>
          </el-select>
        </el-form-item>
        <template v-if="!form.defaults">
          <el-form-item label="分享名称"><el-input v-model="form.name" maxlength="60" placeholder="留空时自动生成"/></el-form-item>
          <el-form-item label="到期时间（北京时间）" required>
            <el-date-picker v-model="form.time" type="datetime" format="YYYY-MM-DD HH:mm" value-format="YYYY-MM-DD HH:mm" placeholder="选择日期和时间" style="width:100%"/>
          </el-form-item>
        </template>
        <el-form-item label="访问方式"><el-radio-group v-model="form.mode"><el-radio-button v-for="(label,k) in modes" :key="k" :value="k">{{label}}</el-radio-button></el-radio-group></el-form-item>
        <el-form-item v-if="!form.defaults && form.mode==='password'" label="独立访问密码">
          <el-input v-model="form.password" type="password" show-password autocomplete="new-password" maxlength="128" :placeholder="form.original==='password'?'留空保留原密码':'至少 8 位，请勿使用账号密码'"/>
        </el-form-item>
        <el-form-item v-if="!form.defaults && form.mode==='user'" label="指定用户的网站登录邮箱">
          <el-input v-model.trim="form.email" placeholder="仅限已获网站登录授权的用户"/>
        </el-form-item>
        <el-form-item label="分享页可见内容">
          <el-checkbox-group v-model="form.fields"><el-checkbox value="account">邮箱账号</el-checkbox><el-checkbox value="expiry">会员到期时间</el-checkbox><el-checkbox value="categories">分类标签</el-checkbox></el-checkbox-group>
        </el-form-item>
        <div style="margin:-8px 0 16px;color:var(--el-text-color-secondary);font-size:13px">
          账号密码、2FA 验证码和邮箱验证码不随链接分享。原站权限保持不变。
        </div>
        <el-form-item label="访问次数上限（0 为不限）"><el-input-number v-model="form.quota" :min="0" :precision="0"/></el-form-item>
        <el-alert :type="form.mode==='public'?'warning':'info'" :closable="false" :title="(form.mode==='public'?'持有链接的人都能看到所选内容。':'')+'连续 5 分钟无操作自动锁定。'+(form.id?'修改后原访问会话失效，再次验证将计次。':'')"/>
      </el-form>
      <template #footer><el-button @click="show=false">取消</el-button><el-button type="primary" :loading="busy" @click="save">{{title==='创建分享'?'生成分享链接':'保存'}}</el-button></template>
    </el-dialog>
    <el-dialog v-model="created" title="分享已创建" width="min(92vw,480px)" append-to-body>
      <el-input :model-value="url" readonly @focus="$event.target.select()"/>
      <template #footer><el-button type="primary" @click="copy(url)">复制链接</el-button></template>
    </el-dialog>
    <el-dialog v-model="historyOpen" title="访问记录" width="min(94vw,680px)" append-to-body>
      <p>累计 {{ logs.length }} 次　最后访问 {{ beijing(logs[0]?.opened) }}（北京时间）</p>
      <el-table :data="logs" max-height="400" empty-text="暂无访问记录">
        <el-table-column label="访问时间" width="168"><template #default="{row}">{{beijing(row.opened)}}</template></el-table-column>
        <el-table-column label="IP 地址" prop="ip" min-width="150"/><el-table-column label="设备" prop="device"/><el-table-column label="浏览器" prop="browser"/>
      </el-table>
    </el-dialog>
  </section>
</template>
<script setup>
import {ref,computed,onMounted,onUnmounted,watch} from 'vue'
import {ElMessage,ElMessageBox} from 'element-plus'
import {request} from '@/shared/utils/request'
import {beijing,shareURL} from './common'
const props=defineProps({initial:Array})
const emit=defineEmits(['consumed'])
const modes={public:'公开链接',password:'访问密码',user:'指定用户'}
const colors={'分享中':'success','已暂停':'warning','已过期':'danger','已取消':'info','次数已用完':'warning'}
const statuses=['全部',...Object.keys(colors)]
const links=ref([]),cards=ref([]),defaults=ref({mode:'password',fields:['account','expiry'],quota:0})
const form=ref({}),show=ref(false),title=ref(''),busy=ref(false),loading=ref(true)
const logs=ref([]),historyOpen=ref(false),created=ref(false),url=ref('')
const tab=ref('全部'),query=ref(''),page=ref(1),now=ref(Date.now())
function duration(ms){
  const minutes=Math.ceil(ms/60000)
  return [Math.floor(minutes/1440)+' 天',Math.floor(minutes/60)%24+' 小时',minutes%60+' 分钟'].filter(x=>!x.startsWith('0 ')).join(' ')
}
function status(l){
  if(l.state==='cancelled')return '已取消'
  if(l.expires<=now.value)return '已过期'
  if(l.state==='paused')return '已暂停'
  return l.quota && l.visits>=l.quota?'次数已用完':'分享中'
}
const cardIds=computed(()=>new Set(cards.value.map(c=>c.id)))
const filtered=computed(()=>links.value.filter(l=>(tab.value==='全部'||status(l)===tab.value)&&l.name.toLowerCase().includes(query.value.trim().toLowerCase())))
watch([tab,query],()=>page.value=1)
const post=(path,data)=>request('/api/share/admin/'+path,{method:'POST',body:JSON.stringify(data)})
async function reload(){
  try{
    const result=await request('/api/share/admin/list',{cache:'no-store'})
    links.value=result.links
    cards.value=result.cards
    if(result.defaults)defaults.value=result.defaults
    if(props.initial?.length){edit();emit('consumed')}
  }catch{ /* request displays the error */ }finally{loading.value=false}
}
let clock,refresh
onMounted(()=>{reload();clock=setInterval(()=>now.value=Date.now(),1000);refresh=setInterval(()=>{if(!document.hidden&&!show.value)reload()},30000)})
onUnmounted(()=>{clearInterval(clock);clearInterval(refresh)})
function edit(row,settings=false,manage=false){
  const source=row||defaults.value
  form.value={...source,fields:[...source.fields],ids:[...(row?.ids||props.initial||[])].filter(id=>cards.value.some(c=>c.id===id)),time:row?beijing(row.expires):'',defaults:settings,original:row?.mode,password:''}
  title.value=settings?'默认分享设置':manage?'管理卡片':row?'编辑分享':'创建分享'
  show.value=true
}
async function save(){
  const f=form.value
  const expires=Date.parse(f.time?.replace(' ','T')+':00+08:00')
  if(!f.fields.length)return ElMessage.warning('请至少选择一项展示内容')
  if(!f.defaults){
    if(!f.ids.length)return ElMessage.warning('请选择卡片')
    if(!(expires>Date.now()))return ElMessage.warning('请选择未来的到期时间')
    if(f.mode==='password'&&(f.original!=='password'||f.password)&&f.password.trim().length<8)return ElMessage.warning('访问密码至少 8 位')
    if(f.mode==='user'&&!f.email)return ElMessage.warning('请输入指定用户的登录邮箱')
  }
  if(f.mode==='public'){
    try{
      const names={account:'邮箱账号',expiry:'会员到期时间',categories:'分类标签'}
      await ElMessageBox.confirm('任何持有链接的人都可以查看'+f.fields.map(k=>names[k]).join('、')+'。',f.defaults?'将公开链接设为默认方式？':'确认公开分享？',{type:'warning',confirmButtonText:'确认',cancelButtonText:'返回修改'})
    }catch{return}
  }
  busy.value=true
  try{
    const result=await post('save',{...f,expires,password:f.mode==='password'?f.password:undefined,email:f.mode==='user'?f.email:undefined})
    show.value=false
    if(!f.defaults&&!f.id){url.value=shareURL(result.id);created.value=true;tab.value='全部';query.value='';page.value=1}
    else ElMessage.success('已保存')
    await reload()
  }catch{ /* request displays the error */ }finally{busy.value=false}
}
async function copy(value){
  try{await navigator.clipboard.writeText(value);ElMessage.success('分享链接已复制')}
  catch{url.value=value;created.value=true;ElMessage.warning('请手动复制链接')}
}
async function act(row,action){
  if(action==='copy')return copy(shareURL(row.id))
  if(action==='edit'||action==='cards')return edit(row,false,action==='cards')
  try{
    if(['cancelled','delete'].includes(action))await ElMessageBox.confirm(action==='delete'?'链接将立即失效，分享及访问记录将被删除。原始卡片会保留。':'取消后链接将永久失效，无法恢复。',row.name,{confirmButtonText:'确认',cancelButtonText:'返回',type:'warning'})
    const result=await post('action',{action,id:row.id,revision:row.revision})
    if(action==='logs'){logs.value=result.logs;historyOpen.value=true}
    else await reload()
  }catch{ /* cancellation or request error */ }
}
</script>
<style scoped>
.shares{padding:6px;max-width:1500px;margin:auto}
header,nav{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
header{justify-content:space-between;margin-bottom:18px}
h2{margin:0;font-size:22px}
.panel{padding:20px;background:var(--el-bg-color);border-radius:14px}
nav button{padding:10px 4px;border:0;border-bottom:2px solid transparent;cursor:pointer;background:none;color:var(--el-text-color-primary);font-size:14px}
nav button.selected{color:var(--el-color-primary);border-color:currentColor}
.el-pagination{margin-top:20px;justify-content:flex-end}
@media(max-width:640px){.panel{padding:10px}.shares{padding:0}}
</style>
