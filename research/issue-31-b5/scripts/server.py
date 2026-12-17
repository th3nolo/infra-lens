"""Restricted stdio server and real client transport."""
from base31 import *
import asyncio,shutil
from contextlib import asynccontextmanager
from mcp import ClientSession,StdioServerParameters
from mcp.client.stdio import stdio_client
@asynccontextmanager
async def session(fixture):
    pkg=base/'tools/infra-lens'
    guard=base/'tools/offline.cjs'
    node=shutil.which('node')
    path=base/fixture
    cmd=['--permission','--allow-fs-read='+str(pkg),'--allow-fs-read='+str(guard),'--allow-fs-read='+str(path),
         '--require',str(guard),str(pkg/'bin/infra-lens.mjs'),'mcp','--spec',str(path),'--read-only']
    params=StdioServerParameters(command=node,args=cmd,env=dict(PATH='',TZ='UTC',LANG='C.UTF-8',HOME=str(base/'tmp')),cwd=base/'tmp')
    async with stdio_client(params) as (rx,tx):
        async with ClientSession(rx,tx) as sess:
            init=await sess.initialize()
            check(init.capabilities.experimental['infra-lens']['readOnly'] is True,'read-only mode')
            raw=(await sess.list_tools()).tools
            tools=[dict(name=t.name,description=t.description,inputSchema=t.inputSchema) for t in raw]
            check(len(tools)==19 and not {'infra_scan_repo','infra_changes'}.intersection(t['name'] for t in tools),'catalog size')
            yield sess,tools

def render_catalog(raw):
    rows=[]
    for t in raw:
        args=t['inputSchema'].get('properties',{})
        required=set(t['inputSchema'].get('required',[]))
        signature=', '.join(k+('' if k in required else '?')+':'+str(v.get('type','any')) for k,v in args.items())
        check(required<=set(args),'incomplete signature')
        rows.append(t['name']+'('+signature+') '+t['description'])
    return '\n'.join(rows)
async def catalog():
    fixture='provenance/empty.json'
    if not (base/fixture).exists():save(fixture,dict(readOnly=True,defaultEnv='prod',project=dict(id='catalog'),environments={'prod':dict(nodes=[],edges=[])},findings=[]))
    async with session(fixture) as (sess,tools):
        save('provenance/catalog.json',tools)
        names=[x['name'] for x in tools]
        text=render_catalog(tools)
        (base/'provenance/catalog.txt').write_text(text+'\n')
        print('Read-only MCP',len(names),'tools',len(text),'characters',digest('provenance/catalog.json'))
if __name__=='__main__':asyncio.run(catalog())
