// Dimension chains can run through the numerals and through several rooms.
// Locate the two nearest extension marks enclosing a reading, including dark
// dots on a pale hairline. A paper gap alone carries no scale information.
export function chainSpan({width,height,data},bbox,vertical){
  const {x0,x1,y0,y1}=bbox;
  const a=vertical?y0:x0,b=vertical?y1:x1,lo=vertical?x0:y0,hi=vertical?x1:y1;
  const length=vertical?height:width,depth=vertical?width:height;
  const tone=(p,c)=>{
    if(p<0||c<0||p>=length||c>=depth)return 255;
    const i=4*(vertical?p*width+c:c*width+p);
    return Math.min(data[i],data[i+1],data[i+2]);
  };
  const limit=Math.min(length*.48,Math.max(40,(b-a)*6));
  let best;
  for(let c=Math.max(0,Math.floor(lo-(hi-lo)*.9));c<=Math.min(depth-1,hi+(hi-lo)*.9);c++){
    if(c<lo-(hi-lo)*.6||c>hi+(hi-lo)*.6)continue;
    const mark=p=>{
      if(tone(p,c)>145)return false;
      let up=0,down=0;
      for(let k=1;k<=6;k++){
        if(tone(p,c-k)<175)up++;
        if(tone(p,c+k)<175)down++;
      }
      return up>=2&&down>=2;
    };
    const find=(start,sign)=>{
      for(let p=start;Math.abs(p-start)<limit&&p>=0&&p<length;p+=sign){
        if(!mark(p))continue;
        let end=p;
        while(Math.abs(end-p)<12&&mark(end+sign))end+=sign;
        if(Math.abs(end-p)>10)return null;
        return (end+p)/2;
      }
      return null;
    };
    const left=find(Math.floor(a)-2,-1),right=find(Math.ceil(b)+2,1);
    if(left==null||right==null||right-left<20)continue;
    let total=0,ink=0;
    for(let p=Math.ceil(left)+4;p<right-4;p++){
      if(p>=a-2&&p<=b+2)continue;
      total++;
      if(tone(p,c)<224&&tone(p,c-3)>180&&tone(p,c+3)>180)ink++;
    }
    if(total<8||ink<total*.55)continue;
    const score=ink/total-.3*Math.abs((left+right-a-b)/(right-left));
    if(!best||best.score<score)best={left,right,c,score};
  }
  if(!best)return null;
  const {left,right,c}=best;
  return vertical?{x1:c,y1:left,x2:c,y2:right}:{x1:left,y1:c,x2:right,y2:c};
}

// A short callout is a thickness only when it is printed beside a measured
// band and agrees with its transverse width at the independently solved scale.
export function printedThickness(walls,lines,scale){
  if(!scale)return;
  for(const w of walls){
    const v=w[0]===w[2];
    if(!v&&w[1]!==w[3])continue;
    const measured=scale*w[4],c=w[v?0:1];
    const matches=lines.filter(({text,bbox,confidence})=>{
      if(!bbox||confidence<70||!/^\d{1,2}$/.test(text.trim()))return false;
      const value=Number(text);
      if(value<5||Math.abs(value/measured-1)>.25)return false;
      const {x0,y0,x1,y1}=bbox;
      const along=v?(y0+y1)/2:(x0+x1)/2,across=v?(x0+x1)/2:(y0+y1)/2;
      const readingAcross=v?x1-x0>=y1-y0:y1-y0>=x1-x0;
      return readingAcross&&along>=w[v?1:0]-w[4]&&along<=w[v?3:2]+w[4]&&Math.abs(across-c)<=w[4]*2.5;
    });
    if(matches.length&&matches.every(m=>Number(m.text)===Number(matches[0].text)))w[4]=Number(matches[0].text)/scale;
  }
}
