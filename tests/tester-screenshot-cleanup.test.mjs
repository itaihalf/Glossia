import assert from 'node:assert/strict'
import test from 'node:test'
import uploadScreenshot from '../netlify/functions/tester-screenshot.mjs'
import {purgeFeedbackImages} from '../netlify/functions/tester-screenshot-cleanup.mjs'
import {screenshotsEnabled} from '../netlify/lib/feedback-images.js'

const userId='fa050000-0000-0000-0000-000000000001'
const requestId='fa050000-0000-0000-0000-000000000002'
const path=userId+'/'+requestId+'.jpg'
const sample=Buffer.from([255,216,255,4,5,6,255,217])
const serviceKey='fake-service-role'
function mockProvider(t,responses) {
  for (const [key,value] of Object.entries({
    TESTER_SCREENSHOTS_ENABLED:'true',SUPABASE_URL:'https://example.test',SUPABASE_SERVICE_ROLE_KEY:serviceKey,
  })) {
    const previous=process.env[key]
    process.env[key]=value
    t.after(()=>{if(previous===undefined)delete process.env[key];else process.env[key]=previous})
  }
  const calls=[]
  t.mock.method(globalThis,'fetch',async(input,options)=>{
    const req=new Request(input,options)
    const type=req.headers.get('content-type')
    calls.push({
      url:req.url,method:req.method,auth:req.headers.get('authorization'),type,
      upsert:req.headers.get('x-upsert'),
      body:req.body?type==='image/jpeg'?Buffer.from(await req.arrayBuffer()):await req.json():null,
    })
    return responses.shift()||Response.json({}, {status:400})
  })
  return calls
}
const request=(body=sample,headers={})=>new Request('https://example.test/.netlify/functions/tester-screenshot',{
  method:'POST',headers:{Authorization:'Bearer tester', 'X-Glossia-Feedback-ID':requestId,'Content-Type':'image/jpeg',...headers},body,
})
const authorized=()=>[Response.json({id:userId}),Response.json(true)]
test('production enables screenshots and previews stay disabled',async t=>{
  const prod={deploy:{context:'production'}}
  assert.equal(screenshotsEnabled(prod,{}),true)
  assert.equal(screenshotsEnabled(prod,{TESTER_SCREENSHOTS_ENABLED:'false'}),false)
  assert.equal(screenshotsEnabled(undefined,{}),false)
  const calls=mockProvider(t,[])
  for(const context of ['deploy-preview','branch-deploy']){
    assert.equal((await uploadScreenshot(request(),{deploy:{context}})).status,404)
  }
  assert.equal((await uploadScreenshot(request(sample,{Authorization:''}),prod)).status,401)
  assert.equal(calls.length,0)
})
test('the server derives the exact file from verified identity, checks membership and never upserts',async t=>{
  const calls=mockProvider(t,[...authorized(),Response.json({Key:path})])
  const res=await uploadScreenshot(request(sample,{'x-user-id':requestId,'x-path':'other.jpg','x-request-id':'proxy-trace'}))
  assert.equal(res.status,200)
  assert.deepEqual(await res.json(),{ok:true})
  assert.equal(calls[0].auth,'Bearer tester')
  assert.equal(calls[1].url,'https://example.test/rest/v1/rpc/feedback_upload_allowed')
  assert.deepEqual(calls[1].body,{p_auth_id:userId,p_request_id:requestId})
  assert.equal(calls[2].url,'https://example.test/storage/v1/object/tester-screenshots/'+path)
  assert.equal(calls[2].auth,'Bearer '+serviceKey)
  assert.equal(calls[2].upsert,'false')
  assert.equal(calls[2].type,'image/jpeg')
  assert.deepEqual(calls[2].body,sample)
})
test('a retry succeeds only for the same request and the same bytes',async t=>{
  const duplicate=()=>Response.json({statusCode:'409',error:'Duplicate',message:'Already exists'}, {status:400})
  const calls=mockProvider(t,[...authorized(),duplicate(),new Response(sample),
    ...authorized(),duplicate(),new Response(Buffer.from([255,216,255,1,2,3,255,217]))])
  assert.equal((await uploadScreenshot(request())).status,200)
  assert.equal((await uploadScreenshot(request())).status,409)
  for (const index of [3,7]) {
    assert.equal(calls[index].method,'GET')
    assert.equal(calls[index].url,'https://example.test/storage/v1/object/tester-screenshots/'+path)
  }
})
test('a legacy duplicate response still requires a byte-for-byte match',async t=>{
  const duplicate=()=>Response.json({statusCode:'400',error:'Duplicate',message:'Already exists'}, {status:400})
  mockProvider(t,[...authorized(),duplicate(),new Response(sample),...authorized(),duplicate(),new Response('wrong')])
  assert.equal((await uploadScreenshot(request())).status,200)
  assert.equal((await uploadScreenshot(request())).status,409)
})
test('unauthorized, revoked, invalid, or oversized uploads never reach Storage',async t=>{
  const calls=mockProvider(t,[Response.json({id:userId}),Response.json(false)])
  assert.equal((await uploadScreenshot(request(sample,{Authorization:''}))).status,401)
  assert.equal((await uploadScreenshot(request(sample,{'X-Glossia-Feedback-ID':'../wrong'}))).status,400)
  assert.equal((await uploadScreenshot(request(sample,{'Content-Type':'image/png'}))).status,400)
  assert.equal((await uploadScreenshot(request('not JPEG'))).status,400)
  assert.equal((await uploadScreenshot(request(new Uint8Array(1000001)))).status,400)
  assert.equal((await uploadScreenshot(request())).status,403)
  assert.equal(calls.length,2)
})
test('cleanup only removes paths from the dedicated server RPC using the Storage API',async()=>{
  const removed=[]
  const fake=rows=>({
    rpc(name){
      assert.equal(name,'stale_feedback_images')
      return {abortSignal:()=>({data:rows})}
    },
    storage:{from(bucket){
      assert.equal(bucket,'tester-screenshots')
      return {remove:paths=>{removed.push(...paths);return {data:[]}}}
    }},
  })
  await purgeFeedbackImages(fake([{path}]))
  await purgeFeedbackImages(fake([]))
  await assert.rejects(purgeFeedbackImages(fake([{path:'../wrong.jpg'}])))
  assert.deepEqual(removed,[path])
})
