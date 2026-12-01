const {test}=require('node:test');const assert=require('node:assert/strict');const vm=require('node:vm');const fs=require('node:fs');const path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../assets/js/utils.js'),'utf8');
function ambiente(fetch, sessionStorage=null, localStorage=null){
  const storage=()=>{const m=new Map();return{get length(){return m.size},key:i=>[...m.keys()][i]||null,getItem:k=>m.get(k)||null,setItem:(k,v)=>m.set(k,String(v)),removeItem:k=>m.delete(k)}};
  const window={OFICINA_CONFIG:{apiBase:'http://localhost:8080',timeoutMs:5000}};
  const location={replace:url=>location.destino=url};localStorage=localStorage||storage();sessionStorage=sessionStorage||storage();
  const contexto={window,location,localStorage,sessionStorage,fetch,Headers,Response,FormData,Blob,AbortController,setTimeout,clearTimeout,URL,TypeError,btoa};
  vm.runInNewContext(source,contexto);return{api:window.Oficina,location,localStorage,sessionStorage};
}
const login={token:'jwt.real.assinado',id:9,email:'nome@teste.com',tipoUsuario:'PROFISSIONAL',perfil:{nome:'Teste'}};
const retornoLogin={token:login.token,usuario:{id:login.id,email:login.email,tipoUsuario:login.tipoUsuario,perfil:login.perfil}};
test('login público e requisições protegidas enviam Bearer; payload usa os campos nativos',async()=>{
  const chamadas=[];const a=ambiente(async(url,op)=>{chamadas.push([url,op]);return new Response(JSON.stringify(url.endsWith('/login')?retornoLogin:[]),{status:200})});
  await a.api.login(login.email,'Senha123!');await a.api.get('/paciente');
  assert.equal(chamadas[0][1].headers.get('Authorization'),null);assert.equal(chamadas[1][1].headers.get('Authorization'),'Bearer jwt.real.assinado');
  assert.deepEqual(JSON.parse(chamadas[0][1].body),{email:login.email,senha:'Senha123!'});
});
test('resposta sem token não cria uma sessão falsa',async()=>{
  const a=ambiente(async()=>new Response(JSON.stringify({id:9,email:login.email}),{status:200}));
  await assert.rejects(a.api.login(login.email,'x'),/sessão válida/);assert.equal(a.localStorage.getItem('oficina.sessao'),null);
});
test('erros textuais e JSON são lidos uma vez e preservam mensagens',async()=>{
  let estado=0;const a=ambiente(async()=>estado===0?new Response(JSON.stringify(retornoLogin),{status:200}):estado===1?new Response('E-mail duplicado.',{status:409}):new Response('{"message":"Paciente não autorizado."}',{status:403}));
  await a.api.login(login.email,'x');estado=1;await assert.rejects(a.api.post('/usuario/criar',{}),/E-mail duplicado/);
  estado=2;await assert.rejects(a.api.get('/paciente/12'),/Paciente não autorizado/);assert.ok(a.api.usuario());
});
test('requisição protegida sem sessão redireciona ao login',async()=>{
  let chamadas=0;const a=ambiente(async()=>{chamadas++;return new Response('[]',{status:200})});
  await assert.rejects(a.api.get('/paciente'),/Faça login para continuar/);
  assert.equal(chamadas,0);assert.equal(a.location.destino,'login.html');
});
test('401 limpa a sessão expirada e redireciona ao login',async()=>{
  let logado=false;const a=ambiente(async()=>logado?new Response('{"message":"Sessão expirada."}',{status:401}):new Response(JSON.stringify(retornoLogin),{status:200}));
  await a.api.login(login.email,'x');a.sessionStorage.setItem('oficina.paciente','{"nome":"Teste"}');logado=true;
  await assert.rejects(a.api.get('/usuario/me'),/expirada/);assert.equal(a.location.destino,undefined);assert.ok(a.localStorage.getItem('oficina.sessao'));assert.equal(a.sessionStorage.getItem('oficina.paciente'),'{"nome":"Teste"}');
});
test('multipart usa o boundary do navegador e não um Content-Type JSON',async()=>{
  const chamadas=[];const a=ambiente(async(url,op)=>{chamadas.push(op);return new Response(JSON.stringify(retornoLogin),{status:200})});
  await a.api.login(login.email,'x');const form=new FormData();form.append('arquivo',new Blob(['conteúdo']),'exercicio.txt');await a.api.post('/anexo/criar?idPostagem=1',form);
  assert.equal(chamadas[1].headers.get('Content-Type'),null);assert.equal(chamadas[1].body,form);assert.equal(chamadas[1].headers.get('Authorization'),'Bearer jwt.real.assinado');
});
test('foto do perfil é reutilizada em outras páginas da mesma aba e removida ao sair',async()=>{
  let chamadasFoto=0;
  const fetch=async (url,op)=>{
    if(url.endsWith('/login'))return new Response(JSON.stringify(retornoLogin),{status:200});
    if(url.includes('/usuario/foto?')&&op.method==='POST')return new Response(JSON.stringify({urlFotoPerfil:'/usuario/foto?id=9'}),{status:200});
    chamadasFoto++;
    return new Response(new Blob(['foto'],{type:'image/png'}),{status:200});
  };
  const cache=ambiente(fetch).sessionStorage;
  const primeira=ambiente(fetch,cache);await primeira.api.login(login.email,'x');
  const img1={};await primeira.api.imagem(img1,'/usuario/foto?id=9',true);
  assert.match(img1.src,/^data:image\/png;base64,/);assert.equal(chamadasFoto,1);
  const segunda=ambiente(fetch,cache,primeira.localStorage);
  const img2={};await segunda.api.imagem(img2,'/usuario/foto?id=9',true);
  assert.equal(img2.src,img1.src);assert.equal(chamadasFoto,1);
  await segunda.api.foto(9,new Blob(['nova foto'],{type:'image/png'}));
  const img3={};await segunda.api.imagem(img3,'/usuario/foto?id=9',true);
  assert.equal(chamadasFoto,2);
  segunda.api.sair(false);assert.equal(cache.getItem('oficina.avatar.%2Fusuario%2Ffoto%3Fid%3D9'),null);
});
test('falha de rede retorna mensagem compreensível',async()=>{
  const a=ambiente(async()=>{throw new TypeError('Failed to fetch')});await assert.rejects(a.api.login(login.email,'x'),/conectar ao servidor/);
});
