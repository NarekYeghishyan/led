import re,json,sys
want={'s1_options','s1_options_ml','s1_product_options_rel','s1_category_options_rel','s1_datasource','s1_datasource_ml','s1_product','s1_category_ml'}
out={k:[] for k in want}; cols={}
cur=None
def parse(line):
    r=[];i=1;n=len(line)
    while i<n:
        c=line[i]
        if c=="'":
            j=i+1;b=[]
            while line[j]!="'" or line[j+1:j+2]=="'":
                if line[j]=='\\': b.append({'n':'\n','r':'\r'}.get(line[j+1],line[j+1]));j+=2
                elif line[j]=="'": b.append("'");j+=2
                else: b.append(line[j]);j+=1
            r.append(''.join(b));i=j+1
        else:
            j=i
            while line[j] not in ',)': j+=1
            v=line[i:j].strip(); r.append(None if v=='NULL' else v);i=j
        if line[i]==')':break
        i+=1
        while line[i]==' ':i+=1
    return r
for l in open(sys.argv[1],encoding='utf8',errors='replace'):
    m=re.match(r'INSERT INTO `([^`]+)` \((.*?)\) VALUES',l)
    if m: cur=m[1] if m[1] in want else None; cols[m[1]]=re.findall('`([^`]+)`',m[2]); continue
    if cur and l.startswith('('): 
        try: out[cur].append(dict(zip(cols[cur],parse(l))))
        except Exception as e: print(cur,l[:100],e)
out['s1_product']=[{k:p[k] for k in('id','articule','alias','category','active')} for p in out['s1_product']]
json.dump(out,open(sys.argv[2],'w',encoding='utf8'),ensure_ascii=False)
for k in out: print(k,len(out[k]),out[k][:3])
