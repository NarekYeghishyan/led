import json,sys,gzip,re,html,time,urllib.request,urllib.parse
from concurrent.futures import ThreadPoolExecutor
S=sys.argv[1]
d=json.load(open(S+'/dump.json',encoding='utf8'))
alias={}
for p in d['s1_product']:
    if p['articule'] and p['alias'] and (p['articule'] not in alias or p['active']=='1'): alias[p['articule']]=p['alias']
P=[json.loads(l) for l in gzip.open(S+'/prod.gz','rt',encoding='utf8') if l.startswith('{')]
def get(u):
    for t in range(3):
        try:
            with urllib.request.urlopen(urllib.request.Request(u,headers={'User-Agent':'Mozilla/5.0'}),timeout=30) as r: return r.read().decode('utf8','replace')
        except urllib.error.HTTPError as e:
            if e.code==404: return None
        except Exception: pass
        time.sleep(2)
    return None
def table(h):
    i=h.find('parameters_list'); 
    if i<0: return []
    t=h[i:h.find('</table>',i)]
    return [[html.unescape(a).strip(),html.unescape(b).strip()] for a,b in re.findall(r'<tr><td>(.*?)</td><td>(.*?)</td></tr>',t,re.S)]
def one(p):
    c=str(p['code']); h=None
    if c in alias: h=get('https://www.led.am/ru/products/category/'+urllib.parse.quote(alias[c])+'.html')
    if not h or 'product_current_price' not in h[:h.find('similar_pr_block')]:
        h=None
        for q in (p['name'], re.sub(r'\s*\(.*','',p['name'])):
            s=get('https://www.led.am/ru/search.html?term='+urllib.parse.quote(q)) or ''
            m=re.search(r'href="(/ru/products/[^"]*_'+c+r'\.html)"',s)
            if m: h=get('https://www.led.am'+urllib.parse.quote(m[1],safe='/%')); break
    return c,(table(h) if h else None)
todo=[p for p in P if p['stock']]
out={}
with ThreadPoolExecutor(4) as ex:
    for c,t in ex.map(one,todo): out[c]=t
json.dump(out,open(S+'/live.json','w',encoding='utf8'),ensure_ascii=False)
print(len(todo),'not found',sum(v is None for v in out.values()),'empty',sum(v==[] for v in out.values()))
