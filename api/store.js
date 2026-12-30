import {createHmac} from 'crypto';
const E=process.env;
const db=(...c)=>fetch(E.KV_REST_API_URL,{method:'POST',headers:{Authorization:'Bearer '+E.KV_REST_API_TOKEN},body:JSON.stringify(c)}).then(r=>r.json()).then(r=>{if(r.error)throw Error(r.error);return r.result});
const reviews=async()=>{const h=await db('HGETALL','reviews')||[];return h.filter((_,i)=>i%2).map(x=>JSON.parse(x)).sort((a,b)=>b.at-a.at)};
const sign=t=>createHmac('sha256',E.ADMIN_PASSWORD).update(String(t)).digest('hex');
export default async(req,res)=>{
 const send=(o,s=200)=>res.status(s).json(o);res.setHeader('Cache-Control','no-store');
 try{
  const ADMIN=E.ADMIN_EMAIL||'spartaclo@gmail.com',ip=String(req.headers['x-forwarded-for']||'').split(',')[0];
  if(!E.KV_REST_API_URL||!E.ADMIN_PASSWORD)return send({error:'Server not set up: add the database and ADMIN_PASSWORD'},500);
  const data={items:{},added:[],codes:[],banner:'',...JSON.parse(await db('GET','sparta')||'{}')},{codes,...open}=data;
  if(req.method==='GET'){res.setHeader('Content-Type','application/javascript; charset=utf-8');return res.end('window.STORE='+JSON.stringify({...open,reviews:(await reviews()).filter(r=>r.ok)}))}
  const b=req.body||{};
  if(b.action==='ping'){const now=Date.now(),id=String(b.id).slice(0,20),page=String(b.page||'').slice(0,30);
   const count=async k=>{await db('ZADD',k,now,id);await db('ZREMRANGEBYSCORE',k,0,now-70000);await db('EXPIRE',k,120);return db('ZCARD',k)};
   return send({online:await count('on'),viewing:page?await count('v:'+page):0})}
  if(b.action==='review'){const name=String(b.name||'').trim().slice(0,40),text=String(b.text||'').trim().slice(0,240),stars=Math.min(5,Math.max(1,b.stars|0));
   if(!name||!text)return send({error:'Write your name and review'},400);
   const n=await db('INCR','rl:'+ip);if(n==1)await db('EXPIRE','rl:'+ip,3600);if(n>3)return send({error:'Please try again later'},429);
   const id=Date.now().toString(36)+Math.random().toString(36).slice(2,6);await db('HSET','reviews',id,JSON.stringify({id,name,text,stars,at:Date.now(),ok:0}));return send({ok:1})}
  if(b.action==='order'){const t=(v,n)=>String(v||'').trim().slice(0,n),o={name:t(b.name,60),phone:t(b.phone,20),address:t(b.address,250),total:Math.max(0,+b.total||0),items:(Array.isArray(b.items)?b.items:[]).slice(0,20).map(i=>({n:t(i.n,60),col:t(i.col,30),size:t(i.size,8),p:+i.p||0}))};
   if(!o.name||!o.phone||!o.items.length)return send({error:'Missing details'},400);
   const n=await db('INCR','rlo:'+ip);if(n==1)await db('EXPIRE','rlo:'+ip,3600);if(n>10)return send({error:'Please try again later'},429);
   const cd=codes.find(c=>c.on&&c.code===String(b.code||'').trim().toUpperCase()),sum=o.items.reduce((s,i)=>s+i.p,0);o.total=sum-(cd?Math.round(sum*cd.pct/100):0);o.code=cd?cd.code:'';
   const id='SPT-'+Date.now().toString(36).toUpperCase();await db('HSET','orders',id,JSON.stringify({...o,id,at:Date.now(),status:'Pending',awb:''}));
   if(E.TEXTBEE_API_KEY&&E.NOTIFY_PHONE)await fetch('https://api.textbee.dev/api/v1/gateway/send-sms',{method:'POST',headers:{'Content-Type':'application/json','x-api-key':E.TEXTBEE_API_KEY},signal:AbortSignal.timeout(5000),body:JSON.stringify({recipients:[E.NOTIFY_PHONE],message:`New order ${id}\n${o.items.map(i=>`${i.n}, ${i.col}, ${i.size}`).join('\n')}\nTotal: Tk ${o.total}\n${o.name}, ${o.phone}\n${o.address}`})}).catch(()=>{});
   return send({ok:1,id})}
  if(b.action==='redeem'){const c=codes.find(c=>c.on&&c.code===String(b.code).trim().toUpperCase());return c?send({code:c.code,pct:c.pct}):send({error:'Invalid code'},404)}
  if(b.action==='login'){const key='fail:'+ip;
   if(+await db('GET',key)>=5)return send({error:'Too many tries. Wait 15 minutes.'},429);
   if(String(b.email).trim().toLowerCase()!==ADMIN.toLowerCase()||b.password!==E.ADMIN_PASSWORD){await db('INCR',key);await db('EXPIRE',key,900);return send({error:'Wrong email or password'},401)}
   const x=Date.now()+288e5;return send({token:x+'.'+sign(x)})}
  const [x,mac]=String(req.headers.authorization||'').split('.');
  if(!(x>Date.now())||mac!==sign(x))return send({error:'Please log in again'},401);
  if(b.action==='rev'){if(b.del)await db('HDEL','reviews',b.id);else{const r=JSON.parse(await db('HGET','reviews',b.id));r.ok=b.ok?1:0;await db('HSET','reviews',b.id,JSON.stringify(r))}return send({ok:1})}
  if(b.action==='order-set'){const o=JSON.parse(await db('HGET','orders',b.id));if(b.status)o.status=String(b.status);if(b.awb!=null)o.awb=String(b.awb).slice(0,40);await db('HSET','orders',b.id,JSON.stringify(o));return send({ok:1})}
  const cb=async(k,path,body)=>{const r=await fetch('https://developers.carrybee.com'+path,{method:body?'POST':'GET',headers:{'Content-Type':'application/json','Client-ID':k.id,'Client-Secret':k.secret,'Client-Context':k.context},body:body&&JSON.stringify(body)}),j=await r.json().catch(()=>({}));if(!r.ok||j.error)throw Error('Carrybee: '+(j.message||r.status)+' '+JSON.stringify(j.causes||j.errors||''));return j.data||j};
  if(b.action==='cb-save'||b.action==='cb-book'){try{
   if(b.action==='cb-save'){const k={id:String(b.id).trim(),secret:String(b.secret).trim(),context:String(b.context).trim()},d=await cb(k,'/api/v2/stores'),list=d.stores||d,st=list.find(s=>s.is_default_pickup_store)||list[0];if(!st)throw Error('Carrybee: no pickup store found');await db('SET','carrybee',JSON.stringify({...k,store:st.id||st.store_id}));return send({ok:1})}
   const k=JSON.parse(await db('GET','carrybee')||'null');if(!k)throw Error('Connect Carrybee in the Courier tab first');
   const o=JSON.parse(await db('HGET','orders',b.order));if(o.awb)throw Error('This order already has a consignment ID');
   const a=await cb(k,'/api/v2/address-details',{query:o.address});
   const d=await cb(k,'/api/v2/orders',{store_id:k.store,merchant_order_id:o.id,delivery_type:1,product_type:1,recipient_name:o.name,recipient_phone:o.phone,recipient_address:o.address,city_id:a.city_id,zone_id:a.zone_id,item_weight:500*o.items.length,item_quantity:o.items.length,collectable_amount:o.total});
   o.awb=d.order?.consignment_id||d.consignment_id;if(!o.awb)throw Error('Carrybee: no consignment ID returned, check the merchant panel');o.status='Processing';await db('HSET','orders',o.id,JSON.stringify(o));return send({ok:1})
  }catch(e){return send({error:e.message.slice(0,200)},400)}}
  if(b.action==='save'){delete b.data.cb;delete b.data.reviews;delete b.data.orders;await db('SET','sparta',JSON.stringify(b.data));return send({ok:1})}
  const h=await db('HGETALL','orders')||[];send({...data,cb:!!await db('GET','carrybee'),reviews:await reviews(),orders:h.filter((_,i)=>i%2).map(x=>JSON.parse(x)).sort((a,b)=>b.at-a.at)});
 }catch(e){send({error:'Server error'},500)}
};
