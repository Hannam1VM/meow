/* ============================================================
 * MEOW · 活体史莱姆 3D 参数图（rose-chart.js）v15 · 黄环眼+双蚊香圈 + 匀速回正 + 点击跳跃 + 眼神跟随 + 无经纬线 + 草履虫分层 + 液泡绕动
 * 暴露：window.RoseChart = { create(el, opts) -> instance }
 *
 * 一只「活的」游戏史莱姆：WebGL fragment shader 光线步进（raymarching）
 * 渲染双层隐式曲面 SDF —— 内核（core）+ 外层胶质（gel），内核透过半透明
 * 胶质层可见，两层颜色有细微色差；8 个隐式控制点落在「2 纬线 × 4 经线」交点，
 * 调一个点沿经纬传播到同线多个点并轻微改变总体积（v11 起不再绘制可见经纬线）。
 *
 * v7 质感（参考史莱姆角色图）：三色布光——青绿主体 + 暖桃侧下补光 + 冷紫
 * 背缘轮廓；大面积柔和顶光 + 明亮小高光；低频云絮做胶体浑浊的次表面感；
 * 噪声等值线做表面细划痕。保留主题绿与全部活体/交互逻辑。
 * v8：SDF 叠加 softFlow() 三道随时间游走的行波（法线随之起伏 → 滑软果冻感）；
 *     经纬线宽收至 ~2.6 设备像素（发丝细线）。
 * v9：外层「海水涌浪」waveField()——相位推进速度绑定心跳频率（uBeatHz），
 *     心跳一次 = 涌浪推进一拍，表面像活体表皮随脉搏起伏；
 *     uSpinEnergy（旋转角速度能量）激发「物理扰动涟漪」spinRipple()，
 *     旋转时表面被搅动、停下后阻尼衰减（像细菌摆动后的黏弹回弹）；
 *     外层波动与内核波动解耦，只在胶质层叠加；经纬线限制前半球
 *     + 极点淡出 + 抗锯齿过渡，消除截图中的尖角/断层。
 * v10：经纬线南北极「平滑汇聚」替代硬淡出——经线随 |lat|→π/2 逐渐向极轴
 *     收拢并汇于极点，纬线在极区加密收束，消除两极衔接断层；
 *     外层由双层扩为多层渐变——外胶质(gel)/中胶层(meso)/内质(core) 三层
 *     同心 SDF，颜色由浅到深逐层过渡，像草履虫的外质-内质分层；
 *     内部 6 颗「液泡/食物泡」小球随心跳李萨如绕动（相位绑定心跳频率），
 *     径向约束在内核内（clamp 到内切球半径），永不越出几何体边界。
 * v11：移除全部可见经纬线（外壳/中胶层/内核网格 + 降级层网格全部删去）——
 *     控制点联动形变照旧（捏一点仍沿经纬传播到同线多点并改变体积），
 *     触感凹陷/划痕/追光/液泡/三层渐变/活体运动全部保留，表面更纯净通透。
 * v12：加两颗「豆豆眼」——深色圆瞳 + 白色高光点，固定在物体空间脸部方向（默认视角
 *     正对），随软体旋转，转到背面自然消失；高光随心音节拍微闪；降级 2D 版同步。
 * v13：豆豆眼改细长椭圆 + 定时眨眼（每 4.2s 闭合 ~0.2s，纵向压扁成横线）+ 晃动
 *     过快时变旋转「蚊香圈」（晕）——独立 dizzyEnergy 快起慢落(τ=1.5s)，与表面涟漪
 *     的 spinEnergy 解耦；高光晕时隐藏、恢复后渐显；降级 2D 同步眨眼+椭圆。
 * v15：① 眼睛重写——参考图深色眼白 + 明黄环形瞳孔（黄瞳），眼神跟随；晕眩改为参考图「双蚊香圈」
 *     （两条阿基米德螺旋反向旋转）；眨眼保留。② 惯性回正——拖拽松手后按匀速不变的角速度
 *     RETURN_SPEED=1.9rad/s 回正到正面 HOME(yaw0.58/pitch-0.22)，到位即停，手感恒定可预期。
 *     ③ 点击跳跃——轻点触发向上初速 v0=3.2，重力 g=9.8 积分 + 回弹系数 0.36，上下跳跳。
 * v14：① 眼睛跟随鼠标——鼠标归一化方向经视图→物体旋转 R 投影到脸部切平面，
 *     双眼中心沿切向偏移（幅度 0.12），高光再叠一点视线偏移；进入画布渐显、离开渐隐回正。
 *     ② 旋转惯性——拖动 orbit 时记录瞬时角速度（指数平滑），松手后按 τ=0.62s
 *     摩擦阻尼继续旋转；抓住时立即刹停，停住再松手不会甩飞。表面涟漪/晕眩仍由真实角速度驱动。
 *     ③ 豆豆眼放大约 25%（半宽 0.075→0.095、半高 0.150→0.185、高光同步放大），
 *     降级 Canvas 2D 同尺寸放大并同步跟随鼠标。
 *
 * 【没有圆点/没有线】所有控制手柄与经纬线都抽象掉：光标靠近控制点时，胶质表面会浮现
 * 柔和的触感凹陷与微光；直接「摸」在史莱姆表面上下拖动即可捏参数。
 *
 * 【活体运动 · 心跳公式】（详见 docs/modules/rose-活体运动公式.md）
 *   心周期 T = 1.08 s（≈55.6 bpm，静息软体）
 *   双峰心音波形：h(φ) = exp(-((φ-0.14)/0.07)²) + 0.55·exp(-((φ-0.38)/0.10)²)
 *   φ = (t mod T)/T；第一峰=收缩「咚」，第二峰=舒张「嗒」
 *   慢呼吸：B(t) = 0.5 + 0.5·sin(2π·t/4.2s)
 *   位移：  amp = 0.006·B + 0.010·h   （SDF 距离单位；amp↑=膨胀）
 *   亮度：  col *= 1 + 0.09·min(h,1)  （心跳时整体提亮，像充血）
 *
 * 交互：
 *   - 空白处拖动   = orbit（改变面朝自己的方向）
 *   - 表面控制点拖动 = 捏合该参数（联动同经纬线的多个点 + 整体体积）
 *   - 鼠标移动     = 追光高光 + 眼睛跟随视线 + 靠近交点时表面触感反馈
 *   - 松手后       = 团块按松手瞬间角速度继续旋转（惯性 + 摩擦阻尼）
 * 降级：WebGL 不可用回退 Canvas 2D 双层渐变球（接口一致）。
 *
 * opts: axes:[{key,label,min,max,step,value}], onChange, colors:{base,spec}
 * instance: setValues/getValues/pulse/rotate/refreshTheme/getVertexScreens/destroy/canvas/useWebGL
 * 颜色：默认读取主题变量 --primary（换肤自动跟随），也可 opts.colors 覆盖；
 *       内核=CORE(BASE×0.78 略深)，胶质=GEL(BASE 提亮 6% 略浅)。
 * Agent 归属：rose-agent
 * ============================================================ */
(function (root) {
  'use strict';

  function clamp(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }
  function roundTo(v, step) { return +(Math.round(v / step) * step).toFixed(4); }

  // 经纬控制笼：控制点落在「2 条纬线 × 4 条经线」的交点上（边上），
  // 连成经纬网格。每个点携带自己的经/纬度供 shader 沿经纬传播形变。
  function latLonGrid(n) {
    var pts = [], lats = [0.62, -0.62]; // 上/下两条纬线（≈±35.5°）
    for (var i = 0; i < n; i++) {
      var lon = (i % 4) * (Math.PI / 2);          // 4 条经线：0/90/180/270
      var lat = lats[Math.floor(i / 4) % 2];      // 交替落在上/下纬线
      var cl = Math.cos(lat);
      pts.push({ x: cl * Math.cos(lon), y: Math.sin(lat), z: cl * Math.sin(lon), lon: lon, lat: lat });
    }
    return pts;
  }

  // ---------- 着色器 ----------
  var VS = [
    'attribute vec2 aPos;',
    'void main(){ gl_Position = vec4(aPos, 0.0, 1.0); }',
  ].join('\n');

  var FS = [
    'precision highp float;',
    'uniform vec2  uRes;',
    'uniform float uTime;',
    'uniform vec2  uRot;',       // yaw, pitch
    'uniform vec3  uLight;',     // 光源方向（视图空间）
    'uniform float uAmp;',       // 活体位移：呼吸 + 心跳（>0 膨胀）
    'uniform float uBeat;',      // 心跳亮度脉冲 0..1
    'uniform float uBeatHz;',    // 心跳频率（Hz），驱动外层涌浪相位推进
    'uniform float uSpinEnergy;',// 旋转角速度能量 0..1，激发物理扰动涟漪
    'uniform float uDizzy;',     // 晕眩强度 0..1，晃动过快时眼睛变蚊香圈（快起慢落）
    'uniform vec2  uGaze;',      // 鼠标方向（画布归一化 -1..1），眼睛跟随
    'uniform float uGazeAmt;',   // 跟随权重：鼠标进入渐显 1 / 离开渐隐 0
    'uniform float uP[8];',      // 8 个参数归一化值
    'uniform vec3  uCtrl[8];',   // 8 个控制点方向（物体空间）
    'uniform vec3  uBase;',      // 主题色 0..1
    'uniform vec3  uSpec;',      // 高光色 0..1
    'uniform vec3  uGel;',       // 外层胶质色（略浅）
    'uniform vec3  uCore;',      // 内核色（略深）
    'uniform vec3  uTouchDir;',  // 触摸点方向（物体空间）
    'uniform float uTouchAmt;',  // 触摸强度 0..1
    'uniform float uHit;',       // 结果命中脉冲 0..1
    'uniform float uJump;',      // v15 点击跳跃位移（SDF 视空间 y 偏移）
    '',
    'const float PI = 3.14159265;',
    'float sdRoundBox(vec3 p, vec3 b, float r){',
    '  vec3 q = abs(p) - b + r;',
    '  return length(max(q, 0.0)) + min(max(q.x, max(q.y, q.z)), 0.0) - r;',
    '}',
    'mat3 rotY(float a){ float c=cos(a),s=sin(a); return mat3(c,0.0,-s, 0.0,1.0,0.0, s,0.0,c); }',
    'mat3 rotX(float a){ float c=cos(a),s=sin(a); return mat3(1.0,0.0,0.0, 0.0,c,s, 0.0,-s,c); }',
    'float lonOf(vec3 d){ return atan(d.z, d.x); }',
    'float latOf(vec3 d){ return asin(clamp(d.y, -1.0, 1.0)); }',
    'float wrapPi(float a){ return atan(sin(a), cos(a)); }',
    '// --- 参考图质感：低频云絮（次表面浑浊）+ 噪声等值线（手绘划痕）---',
    'float hash13(vec3 p){ return fract(sin(dot(p, vec3(127.1,311.7,74.7)))*43758.5453); }',
    'float vnoise(vec3 p){',
    '  vec3 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);',
    '  return mix(mix(mix(hash13(i),hash13(i+vec3(1.0,0.0,0.0)),f.x),',
    '                 mix(hash13(i+vec3(0.0,1.0,0.0)),hash13(i+vec3(1.0,1.0,0.0)),f.x),f.y),',
    '             mix(mix(hash13(i+vec3(0.0,0.0,1.0)),hash13(i+vec3(1.0,0.0,1.0)),f.x),',
    '                 mix(hash13(i+vec3(0.0,1.0,1.0)),hash13(i+vec3(1.0,1.0,1.0)),f.x),f.y),f.z);',
    '}',
    '',
    '// 基础形体：圆角方块（折角放缓）+ 经纬联动形变 + 全局体积项',
    'float shapeField(vec3 p){',
    '  float r = length(p);',
    '  vec3 d = p / max(r, 0.0001);',
    '  float lon = lonOf(d), lat = latOf(d);',
    '  float taper = 1.0 - 0.035 * max(p.y, 0.0);',  // v10 收窄更柔，顶部不尖
    '  vec3 q = p; q.xz /= taper;',
    '  float box = sdRoundBox(q, vec3(0.46), 0.42);',  // 大圆角：圆顿史莱姆体
    '  float def = 0.0, mean = 0.0;',
    '  // v10 极点形变收敛：|lat|>0.95 时顶点鼓包平滑归零，消除两极尖角/断层',
    '  float poleCalm = 1.0 - smoothstep(0.95, 1.40, abs(lat));',
    '  for(int i=0;i<8;i++){',
    '    vec3 c = uCtrl[i];',
    '    float dLon = wrapPi(lon - lonOf(c));',
    '    float dLat = lat - latOf(c);',
    '    float meridian = exp(-dLon*dLon*5.0) * 0.62;',
    '    float parallel = exp(-dLat*dLat*9.0) * 0.50;',
    '    float cross = max(meridian, parallel);',
    '    float knot   = exp(-(dLon*dLon+dLat*dLat)*7.0);',
    '    float w = max(cross, knot);',
    '    def += w * (uP[i] - 0.5) * 0.22;',
    '    mean += uP[i] - 0.5;',
    '  }',
    '  def *= poleCalm;',
    '  return box - def - mean*0.012;',
    '}',
    '// 触感凹陷：光标靠近经纬交点时，胶质表面被「按」出一个浅坑',
    'float touchField(vec3 p){',
    '  vec3 d = normalize(p);',
    '  float a = max(dot(d, normalize(uTouchDir)), 0.0);',
    '  float k = pow(a, 20.0) * uTouchAmt;',
    '  return k * 0.075;',  // 正值 = 表面向内凹
    '}',
    '// ---- v9 外层「海水涌浪」：相位推进绑定心跳频率，心跳一次=涌浪推进一拍 ----',
    '// 用笛卡尔方向做波，避免经线在极点汇聚产生尖点；ph 随 uBeatHz 线性推进。',
    'float waveField(vec3 p){',
    '  vec3 d = normalize(p);',
    '  float ph = uTime * uBeatHz * 6.2831853;',  // 心跳相位（rad），频率=心率
    '  float w = 0.0;',
    '  w += sin(d.x*2.8 + ph) * 0.40;',                                    // 主涌浪
    '  w += sin(d.y*2.2 - ph*0.62) * cos(d.z*1.9 + ph*0.30) * 0.30;',      // 交叉长波
    '  w += sin((d.x + d.y*0.8 - d.z*0.6)*4.6 - ph*0.41) * 0.18;',        // 斜向短波
    // v10 两极完全收敛：经向在极点汇聚，波动归零可避免顶出尖角/断层（赤道涌浪最强）
    '  w *= 1.0 - smoothstep(0.72, 0.97, abs(d.y));',
    '  return w;',
    '}',
    '// ---- v9 旋转物理扰动：旋转能量激发沿轴向外扩的涟漪，停下后阻尼衰减 ----',
    '// 像细菌摆尾后黏弹表面回弹：uSpinEnergy 由 JS 端角速度能量平滑驱动。',
    'float spinRipple(vec3 p){',
    '  vec3 d = normalize(p);',
    '  float axial = abs(d.y);',                                  // 到旋转轴的「纬度」
    '  float rings = sin(axial*6.5 - uTime*4.6);',                // 环形波前外扩
    '  float swirl = sin(lonOf(d)*2.0 + d.y*2.4 - uTime*3.7);',   // 斜向涡流（sin(2·lon) 在 ±π 连续）
    '  float poleCalm = 1.0 - smoothstep(0.72, 0.98, axial);',    // v10 极点收敛，避免旋转涟漪顶出尖角
    '  return (rings*0.6 + swirl*0.4) * uSpinEnergy * poleCalm;',
    '}',
    '// 外层胶质吃涌浪 + 旋转扰动；内核只留极弱涌浪（固态核心不被搅动）',
    'float mapGel(vec3 p){ return shapeField(p) + touchField(p) + waveField(p)*0.022 + spinRipple(p)*0.026 - uAmp; }',
    'float mapCore(vec3 p){',
    '  float s = 0.74;',   // 内核半径 ≈ 胶质 74%，留出可见胶质壳
    '  return shapeField(p/s)*s + touchField(p)*0.4 + waveField(p)*0.007 - uAmp*0.55;',
    '}',
    '// ---- v10 多层渐变：中胶层 meso（介于 gel 1.0 与 core 0.74 之间的过渡壳）----',
    'float mapMeso(vec3 p){',
    '  float s = 0.87;',
    '  return shapeField(p/s)*s + touchField(p)*0.7 + waveField(p)*0.014 - uAmp*0.78;',
    '}',
    '',
    '// ---- v10 液泡/食物泡：6 颗小球随心跳李萨如绕动，径向硬约束在内核内切球 ----',
    'const int NDROP = 6;',
    '// 第 i 颗液泡中心：轨道相位绑定心跳频率 uBeatHz，各滴不同相位/频率比形成李萨如。',
    '// 收缩期(uBeat 高)轻微外扩+加速；最终 clamp 到 CORE_INSCRIBE 内切半径，永不越界。',
    'vec3 dropCenter(int i){',
    '  float fi = float(i);',
    '  float ph = uTime * uBeatHz * 6.2831853;',          // 与涌浪同源的心跳相位
    '  float sp = 0.35 + 0.06*fi;',                        // 每滴不同绕动速率（0.35..0.65 拍/圈）
    '  vec3 orbit = vec3(',
    '    sin(ph*sp*1.0 + fi*1.1),',
    '    sin(ph*sp*1.3 + fi*2.3),',
    '    cos(ph*sp*0.8 + fi*3.7));',
    '  orbit *= 1.0 + 0.12*uBeat;',                        // 收缩期轨道略外扩
    '  float CORE_INSCRIBE = 0.26;',                       // 内核内切半径（core s=0.74 → 内切≈0.34，留安全边）
    '  float L = length(orbit);',
    '  float reach = CORE_INSCRIBE * (0.62 + 0.38*fract(fi*0.618));', // 每滴活动半径不同
    '  if(L > 0.0001) orbit *= min(reach, L) / L;',
    '  return orbit;',
    '}',
    'float dropRadius(int i){ return 0.034 + 0.016*fract(float(i)*0.414) + 0.005*uBeat; }',
    '// 视线与球解析求交，返回最近正 t；未命中返回 -1（用于液泡，免二次步进）',
    'float raySphere(vec3 ro, vec3 rd, vec3 ce, float ra){',
    '  vec3 oc = ro - ce;',
    '  float b = dot(oc, rd), c = dot(oc, oc) - ra*ra;',
    '  float h = b*b - c;',
    '  if(h < 0.0) return -1.0;',
    '  h = sqrt(h);',
    '  float t0 = -b - h, t1 = -b + h;',
    '  return (t0 > 0.0) ? t0 : ((t1 > 0.0) ? t1 : -1.0);',
    '}',
    'vec3 calcNormalG(vec3 p){',
    '  vec2 e = vec2(0.008, 0.0);',
    '  return normalize(vec3(',
    '    mapGel(p+e.xyy)-mapGel(p-e.xyy),',
    '    mapGel(p+e.yxy)-mapGel(p-e.yxy),',
    '    mapGel(p+e.yyx)-mapGel(p-e.yyx)));',
    '}',
    'vec3 calcNormalC(vec3 p){',
    '  vec2 e = vec2(0.008, 0.0);',
    '  return normalize(vec3(',
    '    mapCore(p+e.xyy)-mapCore(p-e.xyy),',
    '    mapCore(p+e.yxy)-mapCore(p-e.yxy),',
    '    mapCore(p+e.yyx)-mapCore(p-e.yyx)));',
    '}',
    'vec3 calcNormalM(vec3 p){',
    '  vec2 e = vec2(0.010, 0.0);',
    '  return normalize(vec3(',
    '    mapMeso(p+e.xyy)-mapMeso(p-e.xyy),',
    '    mapMeso(p+e.yxy)-mapMeso(p-e.yxy),',
    '    mapMeso(p+e.yyx)-mapMeso(p-e.yyx)));',
    '}',
    'void main(){',
    '  vec2 uv = (gl_FragCoord.xy - 0.5*uRes) / uRes.y;',
    '  mat3 R = rotX(uRot.y) * rotY(uRot.x);',
    '  vec3 ro = R * vec3(0.0, 0.0, 3.1);',
    '  vec3 rd = R * normalize(vec3(uv, -1.85));',
    '  float tG = 0.0; bool hitG = false;',
    '  for(int i=0;i<56;i++){',
    '    vec3 p = ro + rd*tG;',
    '    float d = mapGel(p);',
    '    if(d < 0.0013){ hitG = true; break; }',
    '    if(tG > 5.0) break;',
    '    tG += d * 0.86;',
    '  }',
    '  float tM = 0.0; bool hitM = false;',  // v10 中胶层（外胶质与内核之间）
    '  for(int i=0;i<50;i++){',
    '    vec3 p = ro + rd*tM;',
    '    float d = mapMeso(p);',
    '    if(d < 0.0013){ hitM = true; break; }',
    '    if(tM > 5.0) break;',
    '    tM += d * 0.86;',
    '  }',
    '  float tC = 0.0; bool hitC = false;',
    '  for(int i=0;i<44;i++){',
    '    vec3 p = ro + rd*tC;',
    '    float d = mapCore(p);',
    '    if(d < 0.0013){ hitC = true; break; }',
    '    if(tC > 5.0) break;',
    '    tC += d * 0.86;',
    '  }',
    '  vec3 col = vec3(0.0); float alpha = 0.0;',
    '  // 参考图三色布光：冷青主光 + 暖桃补光(左下) + 冷紫轮廓(背缘)',
    '  vec3 WARM = vec3(1.0, 0.62, 0.53);',   // 桃粉暖补
    '  vec3 COOL = vec3(0.55, 0.62, 1.0);',   // 冷紫轮廓
    '  vec3 L2 = normalize(vec3(-0.65, -0.45, 0.55));',  // 暖补光方向
    '  vec3 L3 = normalize(vec3(0.25, 0.35, -0.85));',   // 背轮廓光方向
    '  if(hitG){',
    '    vec3 pG = ro + rd*tG;',
    '    vec3 nG = calcNormalG(pG);',
    '    vec3 V = -rd;',
    '    vec3 L = normalize(uLight);',
    '    vec3 H = normalize(L + V);',
    '    float wrap = clamp(dot(nG,L)*0.5 + 0.5, 0.0, 1.0);',
    '    float diff = max(dot(nG,L), 0.0);',
    '    // ===== v10 多层渐变：外胶质 gel(浅) → 中胶层 meso(中) → 内核 core(深) =====',
    '    // 主漫反射：顶部亮、底部沉（参考图强明度梯度，底部压暗）',
    '    col = uGel * (0.24 + 0.40*wrap + 0.20*diff);',
    '    col *= mix(0.68, 1.0, clamp(nG.y*0.55+0.5, 0.0, 1.0));',  // 下暗上亮
    '    // 内部云絮（低频噪声，胶体浑浊感，缓慢流动）',
    '    float cloud = vnoise(pG*3.4 + vec3(0.0, uTime*0.06, 0.0));',
    '    col *= 0.88 + 0.24*cloud;',
    '    // 暖桃补光：侧下方一大片粉色反光（参考图左侧暖粉），用 mix 避免加色发黄',
    '    float warmWrap = clamp(dot(nG,L2)*0.5 + 0.5, 0.0, 1.0);',
    '    col = mix(col, col*0.52 + WARM*0.78, pow(warmWrap, 2.2)*0.52);',
    '    // ---- 中胶层：透过外胶质看到的中层，颜色介于 gel/core 之间，逐层加深 ----',
    '    vec3 MESO_COL = mix(uGel, uCore, 0.5);',
    '    if(hitM && tM > tG){',
    '      vec3 pM = ro + rd*tM;',
    '      vec3 nM = calcNormalM(pM);',
    '      float wrapM = clamp(dot(nM,L)*0.5 + 0.5, 0.0, 1.0);',
    '      vec3 mCol = MESO_COL * (0.38 + 0.36*wrapM + 0.14*max(dot(nM,L),0.0));',
    '      mCol *= 0.90 + 0.20*vnoise(pM*3.0 + vec3(0.0, uTime*0.05, 0.0));',
    '      // v11：中胶层细经纬已移除，保留纯色分层 + 云絮',
    '      float mesoThin = 1.0 - smoothstep(0.03, 0.16, tM - tG);',
    '      mCol *= 1.0 - mesoThin*0.08;',
    '      col = mix(mCol, col, 0.52);',  // 48% 中胶层可见
    '    }',
    '    // ---- 内核 core：最深层，透过中胶层可见 ----',
    '    if(hitC && tC > tG){',
    '      vec3 pC = ro + rd*tC;',
    '      vec3 nC = calcNormalC(pC);',
    '      float wrapC = clamp(dot(nC,L)*0.5 + 0.5, 0.0, 1.0);',
    '      vec3 cCol = uCore * (0.40 + 0.34*wrapC + 0.17*max(dot(nC,L),0.0));',
    '      cCol *= 0.88 + 0.24*vnoise(pC*3.4 + vec3(0.0, uTime*0.06, 0.0));',
    '      cCol += WARM * clamp(dot(nC,L2)*0.4+0.6,0.0,1.0) * 0.08;',  // 内核也吃暖补
    '      // v11：内核内笼线已移除，保留纯色核心 + 云絮',
    '      float thin = 1.0 - smoothstep(0.04, 0.20, tC - tG);',
    '      cCol *= 1.0 - thin*0.13;',  // 壳薄处略暗，凸显两层
    '      col = mix(cCol, col, 0.55);', // 内核可见度（三层：gel→meso→core 逐层加深）
    '      // ===== v10 内部液泡：草履虫食物泡，随心跳绕动，透过内核隐约可见 =====',
    '      // 视线进入核心后，对 6 颗液泡做解析球求交，取最近命中；越靠内越淡。',
    '      float tDropBest = 1e9; float dropIdx = -1.0;',
    '      for(int d=0; d<NDROP; d++){',
    '        vec3 ce = dropCenter(d);',
    '        float td = raySphere(pC, rd, ce, dropRadius(d));',
    '        if(td > 0.0 && td < tDropBest){ tDropBest = td; dropIdx = float(d); }',
    '      }',
    '      if(dropIdx >= 0.0){',
    '        vec3 pD = pC + rd*tDropBest;',
    '        vec3 nD = normalize(pD - dropCenter(int(dropIdx)));',
    '        float wrapD = clamp(dot(nD,L)*0.5 + 0.5, 0.0, 1.0);',
    '        float hD = max(dot(nD,H), 0.0);',
    '        // 液泡壁：外圈亮边(膜) + 中心半透 + 一点暖色内容物',
    '        float rimD = pow(1.0 - max(dot(nD,V),0.0), 1.8);',
    '        // 内容物：半透明胶体，中心偏暖、边缘偏主题绿（像食物泡内含物）',
    '        vec3 dropCol = mix(uCore, uSpec, 0.42) * (0.46 + 0.34*wrapD);',
    '        dropCol = mix(dropCol, dropCol*0.75 + WARM*0.35, 0.30);', // 内含物微暖
    '        // 液泡膜：一圈清晰亮边 + 内侧暗环（双层膜结构）',
    '        dropCol = mix(dropCol, mix(uGel, uSpec, 0.5)*1.05, rimD*0.72);',
    '        dropCol *= 1.0 - (1.0-smoothstep(0.55,0.85,max(dot(nD,V),0.0)))*0.12;',
    '        dropCol += uSpec * pow(hD, 30.0) * 0.30;',          // 小高光点（收敛，非整点白）
    '        dropCol *= 1.0 + uBeat*0.14;',                       // 心跳时液泡充血提亮
    '        // 深度衰减：液泡越深越淡；在 core 内而非表面，正确遮挡',
    '        float depthD = clamp(tDropBest/0.55, 0.0, 1.0);',
    '        col = mix(col, dropCol, (1.0 - depthD*0.40) * 0.66);',
    '      }',
    '    }',
    '    // ---- 参考图光泽：顶部一大块柔光 + 明亮小高光点 + 冷紫轮廓 ----',
    '    float nh = max(dot(nG,H),0.0);',
    '    float broad = pow(nh, 2.2) * 0.42;',    // 大面积柔和顶光（果冻反光，参考图顶部大块）
    '    float tight = pow(nh, 52.0) * 0.55;',   // 明亮小高光点
    '    col += mix(uSpec, vec3(1.0), 0.55) * (broad + tight);',
    '    // 追光下缘的冷紫轮廓（参考图右上缘蓝紫光）',
    '    float rimB = pow(clamp(dot(nG, L3)*0.5+0.5,0.0,1.0), 2.0) * pow(1.0-max(dot(nG,V),0.0),1.4);',
    '    col = mix(col, col*0.55 + COOL*0.80, rimB*0.62);',
    '    float fres = pow(1.0 - max(dot(nG,V),0.0), 2.6);',
    '    col += mix(uGel, COOL, 0.5) * fres * 0.26;',
    '    // ---- v11 经纬线已移除：保留 sd/front/face 供触感微光与划痕使用 ----',
    '    vec3 sd = normalize(pG);',
    '    float front = clamp(dot(nG,V), 0.0, 1.0);',
    '    float face = mix(0.28, 1.0, front);',                          // 划痕用
    '    // ---- 手绘细划痕：稀疏短弧线，集中在下半部（参考图底部白色细纹）----',
    '    float scratchN = vnoise(pG*26.0 + vec3(7.0,3.0,uTime*0.02));',
    '    float scratch = 1.0 - smoothstep(0.006, 0.018, abs(scratchN-0.58));',
    '    float scratchMask = smoothstep(0.58, 0.74, vnoise(pG*6.0 + vec3(2.0,9.0,1.0)));',
    '    float lowerBias = clamp(0.55 - nG.y, 0.0, 1.0);',  // 偏下半部
    '    scratch *= scratchMask * face * lowerBias * 0.34;',
    '    col += mix(uSpec, vec3(1.0), 0.6) * scratch * 0.18;',
    '    // ---- 触感微光：靠近控制点时表面泛起柔光涟漪（无圆点）----',
    '    float ta = max(dot(sd, normalize(uTouchDir)), 0.0);',
    '    float glow = pow(ta, 18.0) * uTouchAmt;',
    '    col += uSpec * glow * (0.28 + 0.06*sin(ta*36.0 - uTime*7.0));',
    '    // ---- v15 眼睛重写：参考图「深色眼白 + 明黄环形瞳孔」；晕时参考图「双蚊香圈」----',
    '    vec3 FACE = normalize(vec3(0.54, 0.18, 0.82));',             // 脸中心（对齐默认视角 yaw≈0.58/pitch≈-0.22，物体空间固定）
    '    vec3 E_RIGHT = normalize(cross(vec3(0.0,1.0,0.0), FACE));',  // 脸部横向轴
    '    vec3 E_UP = cross(FACE, E_RIGHT);',                          // 脸部纵向轴
    '    // 鼠标视线投影到脸部切平面（眼神跟随）',
    '    vec3 gazeObj = normalize(R * normalize(vec3(uGaze.x*0.82, uGaze.y*0.82, 1.0)));',
    '    vec3 gazeTan = gazeObj - FACE*dot(gazeObj, FACE);',
    '    gazeTan = length(gazeTan) > 0.0001 ? normalize(gazeTan) : E_RIGHT;',
    '    vec2 look = vec2(dot(gazeTan,E_RIGHT), dot(gazeTan,E_UP)) * uGazeAmt;',
    '    vec3 gazeShift = gazeTan * 0.12 * uGazeAmt;',
    '    vec3 EYE_L = normalize(FACE + gazeShift - E_RIGHT*0.26 + E_UP*0.02);',
    '    vec3 EYE_R = normalize(FACE + gazeShift + E_RIGHT*0.26 + E_UP*0.02);',
    '    float eyeFront = smoothstep(0.02, 0.30, front);',
    '    // 眨眼：每 4.2s 一次，闭合约 0.2s',
    '    float blinkCycle = mod(uTime, 4.2);',
    '    float bd = blinkCycle - 2.10;',
    '    float blink = smoothstep(0.10, 0.20, abs(bd));',
    '    // 晃动过快 -> 双蚊香圈（晕）：旋转能量超过阈值时接管眼睛',
    '    float dizzy = smoothstep(0.28, 0.72, uDizzy);',
    '    blink = mix(blink, 1.0, dizzy);',
    '    float eyeShade = 0.0;',   // 眼白（深）遮罩
    '    float ringShade = 0.0;',  // 明黄环形瞳孔遮罩
    '    float spiralShade = 0.0;',// 蚊香线遮罩'
    '    float hiShade = 0.0;',    // 高光遮罩'
    '    vec3 YELLOW = vec3(1.0, 0.82, 0.16);',                     // 参考图黄瞳
    '    // 单眼求值：返回 眼白遮罩 / 黄环遮罩 / 蚊香遮罩 / 高光遮罩（out 参数用局部函数不好传，展开左右眼）',
    '    vec2 eL = vec2(dot(sd,E_RIGHT)-dot(EYE_L,E_RIGHT), dot(sd,E_UP)-dot(EYE_L,E_UP));',
    '    float ryL = 0.170 * mix(0.12, 1.0, blink);',
    '    float rxL = 0.088;',
    '    float edL = length(vec2(eL.x/rxL, eL.y/ryL));',
    '    float whiteL = (1.0-smoothstep(0.88,1.10,edL)) * eyeFront;',
    '    // 黄环：椭圆环带，中心留深色瞳仁；随视线轻微偏移',
    '    vec2 cL = eL - look*0.020;',
    '    float rdL = length(vec2(cL.x/(rxL*0.62), cL.y/(ryL*0.70)));',
    '    float ringL = smoothstep(0.52,0.72,rdL) * (1.0-smoothstep(0.88,1.04,rdL)) * whiteL;',
    '    // 蚊香圈：阿基米德螺旋 rr = a + b·ang + 旋转相位，双线',
    '    float angL = atan(eL.y, eL.x+1e-5), rrL = length(eL);',
    '    float spL = (1.0-smoothstep(0.16,0.22,abs(rrL - 0.030*fract((angL + uTime*5.0)/6.2831853) - 0.006))) * whiteL;',
    '    spL += (1.0-smoothstep(0.16,0.22,abs(rrL - 0.030*fract((angL + uTime*5.0 + 3.14159)/6.2831853) - 0.006))) * whiteL;',
    '    vec2 hL = eL - vec2(-0.026, 0.052) - look*0.014;',
    '    eyeShade=whiteL; ringShade=ringL; spiralShade=spL;',
    '    hiShade=(1.0-smoothstep(0.018,0.034,length(hL))) * eyeFront;',
    '    // 右眼',
    '    vec2 eR = vec2(dot(sd,E_RIGHT)-dot(EYE_R,E_RIGHT), dot(sd,E_UP)-dot(EYE_R,E_UP));',
    '    float ryR = 0.170 * mix(0.12, 1.0, blink);',
    '    float rxR = 0.088;',
    '    float edR = length(vec2(eR.x/rxR, eR.y/ryR));',
    '    float whiteR = (1.0-smoothstep(0.88,1.10,edR)) * eyeFront;',
    '    vec2 cR = eR - look*0.020;',
    '    float rdR = length(vec2(cR.x/(rxR*0.62), cR.y/(ryR*0.70)));',
    '    float ringR = smoothstep(0.52,0.72,rdR) * (1.0-smoothstep(0.88,1.04,rdR)) * whiteR;',
    '    float angR = atan(eR.y, eR.x+1e-5), rrR = length(eR);',
    '    float spR = (1.0-smoothstep(0.16,0.22,abs(rrR - 0.030*fract((angR + uTime*5.0)/6.2831853) - 0.006))) * whiteR;',
    '    spR += (1.0-smoothstep(0.16,0.22,abs(rrR - 0.030*fract((angR + uTime*5.0 + 3.14159)/6.2831853) - 0.006))) * whiteR;',
    '    vec2 hR = eR - vec2(-0.026, 0.052) - look*0.014;',
    '    eyeShade=max(eyeShade,whiteR); ringShade=max(ringShade,ringR); spiralShade=max(spiralShade,spR);',
    '    hiShade=max(hiShade,(1.0-smoothstep(0.018,0.034,length(hR))) * eyeFront);',
    '    // 正常：深色眼白 + 明黄环形瞳孔 + 白高光；晕：双蚊香圈（浅底深线）',
    '    vec3 eyeWhite = vec3(0.055, 0.14, 0.10);',
    '    col = mix(col, mix(eyeWhite, vec3(0.72,0.86,0.78), dizzy), eyeShade*0.94);',
    '    col = mix(col, mix(YELLOW, vec3(1.0), 0.25), ringShade*(1.0-dizzy)*0.96);',
    '    col = mix(col, vec3(0.03,0.06,0.05), clamp(spiralShade,0.0,1.0)*dizzy*0.92);',
    '    col += vec3(1.0) * hiShade * (1.0-dizzy) * (0.66 + 0.34*uBeat);',
    '    // ---- 活体心跳：整体亮度随心音搏动 ----',
    '    col *= 1.0 + uBeat*0.09;',
    '    col += uSpec * uHit * 0.16;',
    '    alpha = 1.0;',
    '  }',
    '  gl_FragColor = vec4(col, alpha);',
    '}',
  ].join('\n');

  function compile(gl, type, src) {
    var s = gl.createShader(type);
    gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
      console.warn('[RoseChart] shader compile:', gl.getShaderInfoLog(s));
      gl.deleteShader(s); return null;
    }
    return s;
  }

  function create(host, opts) {
    opts = opts || {};
    var axes = opts.axes || [];
    var N = Math.min(8, axes.length || 8);
    var values = {};
    axes.forEach(function (a) { values[a.key] = a.value != null ? a.value : (a.min + a.max) / 2; });

    var colors = opts.colors || {};
    // 跟随主题绿：运行时读取 CSS 变量 --primary（回退 --det-primary，默认 #00d992）。
    function readThemeRGB() {
      var raw = '';
      try {
        if (typeof window !== 'undefined') {
          var rootCs = window.getComputedStyle(document.documentElement);
          var bodyCs = document.body ? window.getComputedStyle(document.body) : rootCs;
          // 优先读 body 的 --primary（随 data-theme 切换），再回退根变量。
          raw = (bodyCs.getPropertyValue('--primary') || rootCs.getPropertyValue('--det-primary')
            || rootCs.getPropertyValue('--primary') || '').trim();
        }
      } catch (e) {}
      var m;
      if ((m = /^#([0-9a-f]{6})$/i.exec(raw))) {
        return [parseInt(m[1].slice(0,2),16), parseInt(m[1].slice(2,4),16), parseInt(m[1].slice(4,6),16)];
      }
      if ((m = /^#([0-9a-f]{3})$/i.exec(raw))) {
        return [parseInt(m[1][0]+m[1][0],16), parseInt(m[1][1]+m[1][1],16), parseInt(m[1][2]+m[1][2],16)];
      }
      if ((m = /^rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/i.exec(raw))) {
        return [parseInt(m[1],10), parseInt(m[2],10), parseInt(m[3],10)];
      }
      return [0, 217, 146]; // 主题默认 #00d992
    }
    function applyTheme() {
      var rgb = readThemeRGB();
      BASE = (colors.base || rgb).map(function (x) { return x / 255; });
      SPEC = (colors.spec || rgb.map(function (x) { return Math.round(x + (255 - x) * 0.82); })).map(function (x) { return x / 255; });
      // 两层色差：内核略深（×0.78），胶质略浅（提亮 6%）；差异很小但可辨。
      CORE = BASE.map(function (x) { return clamp(x * 0.78, 0, 1); });
      GEL  = BASE.map(function (x) { return clamp(x * 0.94 + 0.06, 0, 1); });
    }
    var BASE, SPEC, CORE, GEL;
    applyTheme();

    var ctrlDirs = latLonGrid(N);
    var ctrlArr = new Float32Array(24); // 8*3
    for (var ci = 0; ci < 8; ci++) {
      var d = ctrlDirs[Math.min(ci, N - 1)];
      ctrlArr[ci * 3] = d.x; ctrlArr[ci * 3 + 1] = d.y; ctrlArr[ci * 3 + 2] = d.z;
    }
    function pArr() {
      var a = new Float32Array(8);
      for (var i = 0; i < 8; i++) {
        if (i < N) {
          var ax = axes[i];
          a[i] = clamp((values[ax.key] - ax.min) / (ax.max - ax.min || 1), 0, 1);
        } else a[i] = 0.5;
      }
      return a;
    }

    // 视图状态
    var HOME_YAW = 0.58, HOME_PITCH = -0.22; // 正面基准（眼睛与参考图对齐的朝向）
    var yaw = HOME_YAW, pitch = HOME_PITCH;
    // v15：拖拽后按惯性「回正到正面」——角速度匀速不变（不使用指数衰减），
    // 到正面后停止；这样旋转手感一致、每次回正可预期。
    var inertiaX = 0, inertiaY = 0, lastMoveT = 0, returning = false;
    var RETURN_SPEED = 1.9; // rad/s，匀速回正角速度（与帧率无关）
    // v15：点击跳跃物理（速度积分 + 重力 + 两次小回弹）
    var jumpY = 0, jumpV = 0, G = 9.8;
    // v9：旋转角速度能量——旋转时上升、停下后阻尼衰减（激发表面物理扰动涟漪）
    var spinEnergy = 0, dizzyEnergy = 0, lastYaw = yaw, lastPitch = pitch, lastFrameT = 0;
    var light = { x: 0.4, y: 0.62, z: 0.85 }, lightAuto = true;
    // v14：眼睛跟随鼠标（画布归一化方向 + 渐入渐出权重）
    var gaze = { x: 0, y: 0 }, gazeAmt = 0, gazeInside = false;
    var pulseT = -1, startT = 0;
    var hoverIdx = -1, touchAmt = 0; // 无圆点：靠表面触感反馈指示可捏位置

    // ---- 活体心跳公式（与文件头 / docs 一致）----
    // 心周期 T=1.08s（≈55.6bpm）；收缩峰 φ=0.14/σ=0.07，舒张峰 φ=0.38/σ=0.10×0.55
    var BEAT_T = 1.08;
    function gauss(x, mu, sigma) { var z = (x - mu) / sigma; return Math.exp(-z * z); }
    function cardiac(tSec) {
      var ph = (tSec % BEAT_T) / BEAT_T;
      return gauss(ph, 0.14, 0.07) + 0.55 * gauss(ph, 0.38, 0.10); // h(φ)
    }

    var canvas = document.createElement('canvas');
    canvas.className = 'det-rose-canvas';
    canvas.setAttribute('role', 'slider');
    canvas.setAttribute('tabindex', '0');
    function applyA11y() {
      var t = window.__i18n ? window.__i18n.t('rose.a11y') : '活体史莱姆参数图：空白处拖动旋转，在软体表面拖动调整参数';
      canvas.setAttribute('aria-label', t);
    }
    applyA11y();
    if (window.__i18n && window.__i18n.on) window.__i18n.on(applyA11y);
    canvas.style.cssText = 'width:100%;height:100%;display:block;touch-action:none;';
    host.appendChild(canvas);

    // ---- WebGL 初始化（失败则降级 Canvas 2D）----
    var gl = canvas.getContext('webgl', { alpha: true, antialias: true, premultipliedAlpha: false })
          || canvas.getContext('experimental-webgl', { alpha: true, antialias: true });
    var prog = null, loc = {}, useGL = false, ctx2d = null;

    if (gl) {
      var vs = compile(gl, gl.VERTEX_SHADER, VS), fs = compile(gl, gl.FRAGMENT_SHADER, FS);
      if (vs && fs) {
        prog = gl.createProgram();
        gl.attachShader(prog, vs); gl.attachShader(prog, fs); gl.linkProgram(prog);
        if (gl.getProgramParameter(prog, gl.LINK_STATUS)) {
          useGL = true;
          gl.useProgram(prog);
          ['uRes','uTime','uRot','uLight','uAmp','uBeat','uBeatHz','uSpinEnergy','uDizzy','uGaze','uGazeAmt','uP','uCtrl','uBase','uSpec','uGel','uCore','uTouchDir','uTouchAmt','uHit','uJump'].forEach(function (k) {
            loc[k] = gl.getUniformLocation(prog, k);
          });
          var quad = gl.createBuffer();
          gl.bindBuffer(gl.ARRAY_BUFFER, quad);
          gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([
            -1,-1, 1,-1, -1,1, -1,1, 1,-1, 1,1,
          ]), gl.STATIC_DRAW);
          var ap = gl.getAttribLocation(prog, 'aPos');
          gl.enableVertexAttribArray(ap);
          gl.vertexAttribPointer(ap, 2, gl.FLOAT, false, 0, 0);
          gl.disable(gl.DEPTH_TEST);
          gl.enable(gl.BLEND);
          gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
        } else {
          console.warn('[RoseChart] program link:', gl.getProgramInfoLog(prog));
        }
      }
    }
    if (!useGL) { ctx2d = canvas.getContext('2d'); } // 降级路径

    var W = 1, H = 1, DPR = 1;
    function resize() {
      var r = host.getBoundingClientRect();
      DPR = Math.min(2, root.devicePixelRatio || 1);
      W = Math.max(40, r.width); H = Math.max(40, r.height);
      canvas.width = Math.round(W * DPR); canvas.height = Math.round(H * DPR);
      if (useGL) gl.viewport(0, 0, canvas.width, canvas.height);
      else ctx2d.setTransform(DPR, 0, 0, DPR, 0, 0);
    }
    var ro = (typeof ResizeObserver !== 'undefined') ? new ResizeObserver(resize) : null;
    if (ro) ro.observe(host); else root.addEventListener('resize', resize);
    resize();

    // 控制点投影（用于命中与触感反馈，与 shader 的 orbit 数学一致）
    // 半径按「经纬联动权重」计算：调一个点时，同经线/同纬线的多个控制点一起位移。
    function linkedRadius(i) {
      var ci = ctrlDirs[i], def = 0;
      for (var j = 0; j < N; j++) {
        var cj = ctrlDirs[j];
        var dLon = Math.atan2(Math.sin(ci.lon - cj.lon), Math.cos(ci.lon - cj.lon));
        var dLat = ci.lat - cj.lat;
        var meridian = Math.exp(-dLon*dLon*5.0) * 0.62;
        var parallel = Math.exp(-dLat*dLat*9.0) * 0.50;
        var w = Math.max(Math.max(meridian, parallel), Math.exp(-(dLon*dLon+dLat*dLat)*7.0));
        def += w * (nv(j) - 0.5) * 0.22;
      }
      return 0.78 + def;
    }
    function projectCtrl(i) {
      var d = ctrlDirs[i], cyaw = Math.cos(yaw), syaw = Math.sin(yaw);
      var x1 = d.x * cyaw + d.z * syaw, z1 = -d.x * syaw + d.z * cyaw;
      var cp = Math.cos(pitch), sp = Math.sin(pitch);
      var y2 = d.y * cp - z1 * sp, z2 = d.y * sp + z1 * cp;
      var rad = linkedRadius(i);
      var f = 3.1 / (3.1 - z2 * rad);
      var sc = Math.min(W, H) * 0.30;
      return { x: W/2 + x1 * rad * sc * f, y: H/2 - y2 * rad * sc * f, z: z2, facing: z2 > -0.1 };
    }

    // ---- 降级绘制：Canvas 2D 双层渐变球（内核 + 胶质 + 经纬 + 心跳）----
    function drawFallback(tSec, amp, beat) {
      ctx2d.clearRect(0, 0, W, H);
      var cx = W/2, cy = H/2 - jumpY * Math.min(W, H) * 0.33, R = Math.min(W, H) * 0.33 * (1 + amp*1.4);
      var gb = GEL.map(function (x) { return Math.round(x*255); });
      var cb = CORE.map(function (x) { return Math.round(x*255); });
      // 内核（略深）
      var ig = ctx2d.createRadialGradient(cx - R*0.20, cy - R*0.24, R*0.05, cx, cy, R*0.78);
      ig.addColorStop(0, 'rgb(' + Math.min(255,cb[0]+46) + ',' + Math.min(255,cb[1]+38) + ',' + Math.min(255,cb[2]+42) + ')');
      ig.addColorStop(1, 'rgb(' + Math.round(cb[0]*0.58) + ',' + Math.round(cb[1]*0.58) + ',' + Math.round(cb[2]*0.62) + ')');
      ctx2d.fillStyle = ig; ctx2d.beginPath(); ctx2d.arc(cx, cy, R*0.74, 0, Math.PI*2); ctx2d.fill();
      // 胶质层（略浅，半透明覆盖）
      var og = ctx2d.createRadialGradient(cx - R*0.32, cy - R*0.38, R*0.08, cx, cy, R*1.05);
      og.addColorStop(0, 'rgba(' + Math.min(255,gb[0]+60) + ',' + Math.min(255,gb[1]+50) + ',' + Math.min(255,gb[2]+55) + ',0.62)');
      og.addColorStop(0.6, 'rgba(' + gb[0] + ',' + gb[1] + ',' + gb[2] + ',0.46)');
      og.addColorStop(1, 'rgba(' + Math.round(gb[0]*0.46) + ',' + Math.round(gb[1]*0.46) + ',' + Math.round(gb[2]*0.5) + ',0.72)');
      ctx2d.fillStyle = og; ctx2d.beginPath(); ctx2d.arc(cx, cy, R, 0, Math.PI*2); ctx2d.fill();
      // 追光高光 + 心跳提亮
      var lx = cx + light.x*R*0.5, ly = cy - light.y*R*0.5;
      var sg = ctx2d.createRadialGradient(lx, ly, 0, lx, ly, R*0.62);
      sg.addColorStop(0, 'rgba(255,255,255,' + (0.45 + beat*0.12) + ')'); sg.addColorStop(1, 'rgba(255,255,255,0)');
      ctx2d.fillStyle = sg; ctx2d.beginPath(); ctx2d.arc(lx, ly, R*0.62, 0, Math.PI*2); ctx2d.fill();
      // v15 眼睛（降级）：深色眼白 + 明黄环形瞳孔 + 双蚊香圈（晕）+ 跟随鼠标 + 定时眨眼
      var bd = (tSec % 4.2) - 2.10;
      var bt = Math.min(1, Math.max(0, (Math.abs(bd)-0.10)/0.10));
      var blinkY = bt*bt*(3-2*bt);   // 1 睁 / 0 闭
      var dizzy = Math.min(1, Math.max(0, (dizzyEnergy-0.28)/0.44));
      var lookX = gaze.x * gazeAmt * R * 0.075, lookY = gaze.y * gazeAmt * R * 0.060;
      [-0.26, 0.26].forEach(function (dx) {
        var ex = cx + dx*R + lookX, ey = cy - R*0.20 - lookY;
        var erx = R*0.075, ery = R*0.140 * (0.12 + 0.88*blinkY);
        // 眼白（深 / 晕时浅）
        ctx2d.fillStyle = dizzy>0.5 ? 'rgba(184,219,199,0.94)' : 'rgba(14,36,26,0.95)';
        ctx2d.beginPath(); ctx2d.ellipse(ex, ey, erx, Math.max(ery, R*0.012), 0, 0, Math.PI*2); ctx2d.fill();
        if (dizzy>0.5) {
          // 双蚊香圈
          ctx2d.strokeStyle = 'rgba(9,20,15,0.92)'; ctx2d.lineWidth = Math.max(1.2, R*0.012);
          for (var s=0; s<2; s++) {
            ctx2d.beginPath();
            for (var a=0; a<Math.PI*4; a+=0.18) {
              var rr = (0.006 + 0.11*(a/(Math.PI*4))) * erx + s*0.02*erx;
              var ang = a + tSec*5.0 + s*Math.PI;
              var px = ex + Math.cos(ang)*rr, py = ey + Math.sin(ang)*rr*0.7;
              if (a===0) ctx2d.moveTo(px,py); else ctx2d.lineTo(px,py);
            }
            ctx2d.stroke();
          }
        } else if (blinkY > 0.3) {
          // 明黄环形瞳孔 + 中心深瞳仁 + 白高光
          ctx2d.strokeStyle = 'rgba(255,209,41,0.98)'; ctx2d.lineWidth = Math.max(2, R*0.045);
          ctx2d.beginPath(); ctx2d.ellipse(ex+lookX*0.25, ey+lookY*0.25, erx*0.56, ery*0.58, 0, 0, Math.PI*2); ctx2d.stroke();
          ctx2d.fillStyle = 'rgba(255,255,255,' + (0.80 + beat*0.20) + ')';
          ctx2d.beginPath(); ctx2d.arc(ex - erx*0.30, ey - ery*0.30, erx*0.20, 0, Math.PI*2); ctx2d.fill();
        }
      });
    }

    // ---- 帧循环 ----
    var raf = 0, destroyed = false, lastScreens = [], dragMode = null, dragVertex = -1;
    function frame(t) {
      if (destroyed) return;
      if (!startT) startT = t;
      if (pulseT >= 0) { pulseT += 0.016; if (pulseT > 1) pulseT = -1; }
      if (lightAuto) {
        var a = t * 0.0005;
        light.x = Math.cos(a)*0.5; light.y = 0.5 + Math.sin(a*0.8)*0.22; light.z = 0.85;
      }
      // 活体位移：amp = 0.006·B + 0.010·h；心跳同时驱动亮度 uBeat
      var tSec = (t - startT) / 1000;
      var h = cardiac(tSec);
      var breath = 0.5 + 0.5*Math.sin(tSec * (2*Math.PI/4.2));
      var amp = 0.006*breath + 0.010*h;
      var beat = Math.min(1, h);
      // 触感强度缓动：拖动最强，悬停次之，离开归零
      var touchTarget = dragMode === 'vertex' ? 1 : (hoverIdx >= 0 ? 0.55 : 0);
      touchAmt += (touchTarget - touchAmt) * 0.18;
      var dt = lastFrameT ? Math.min(0.05, (t - lastFrameT)/1000) : 0.016; // 真实帧间隔（秒，封顶防跳变）

      // v15 惯性回正：拖拽松手后按「匀速不变」的角速度回到正面 (HOME)，到位即停。
      // 保留松手瞬间的方向作为初始惯性，但速度恒定，不因时间衰减。
      if (dragMode !== 'orbit') {
        if (returning) {
          var dy = HOME_YAW - yaw, dp = HOME_PITCH - pitch;
          var dist = Math.sqrt(dy*dy + dp*dp);
          var step = RETURN_SPEED * dt;
          if (dist <= step) { yaw = HOME_YAW; pitch = HOME_PITCH; returning = false; inertiaX = 0; inertiaY = 0; }
          else {
            yaw += (dy / dist) * step;
            pitch += (dp / dist) * step;
            // 保持恒定角速度的分量，供表面扰动/晕眩能量计算
            inertiaX = (dy / dist) * RETURN_SPEED;
            inertiaY = (dp / dist) * RETURN_SPEED;
          }
        } else if (Math.abs(inertiaX) > 0.002 || Math.abs(inertiaY) > 0.002) {
          // 未被标记为回正时（如键盘旋转），短惯性后归零
          yaw += inertiaX * dt;
          pitch = clamp(pitch + inertiaY * dt, -1.35, 1.35);
          var fric = Math.exp(-dt / 0.62);
          inertiaX *= fric; inertiaY *= fric;
        }
      }
      // v15 点击跳跃：速度积分 + 重力，落地两次小回弹后静止
      if (Math.abs(jumpV) > 0.001 || jumpY > 0.001) {
        jumpV -= G * dt;
        jumpY += jumpV * dt;
        if (jumpY <= 0) {
          jumpY = 0;
          if (Math.abs(jumpV) > 0.6) jumpV = -jumpV * 0.36; // 回弹
          else jumpV = 0;
        }
      }
      // v14 眼神渐入渐出：鼠标进入画布→1，离开→0 并缓慢回正
      gazeAmt += ((gazeInside ? 1 : 0) - gazeAmt) * 0.16;
      if (!gazeInside) { gaze.x *= 0.92; gaze.y *= 0.92; }

      // v9 旋转扰动能量：由 yaw/pitch 每帧角速度求出，快起慢落（黏弹阻尼）。
      // 拖动/惯性旋转 → 能量冲高，表面涌起涟漪；松手后 ~1s 平滑衰减到静止。
      var dYaw = yaw - lastYaw, dPitch = pitch - lastPitch;
      var angSpeed = Math.sqrt(dYaw*dYaw + dPitch*dPitch) / Math.max(dt, 0.001); // 角速度 rad/s
      var drive = clamp(angSpeed * 0.55, 0, 1);         // 灵敏度：角速度(rad/s)→能量
      var decay = Math.exp(-dt / 0.30);                 // 时间常数 τ=0.30s，与帧率无关
      spinEnergy = Math.max(drive, spinEnergy * decay); // 上升即时，停下后 ~0.9s 平滑归零
      // v13 晕眩能量：晃动冲高即时，停下后慢落（τ=1.5s，约 1s 才恢复）→ 蚊香圈看得清
      var dizzyDrive = clamp(angSpeed * 0.75, 0, 1);
      var dizzyDecay = Math.exp(-dt / 1.5);
      dizzyEnergy = Math.max(dizzyDrive, dizzyEnergy * dizzyDecay);
      lastYaw = yaw; lastPitch = pitch; lastFrameT = t;

      var td = (dragMode === 'vertex' ? dragVertex : hoverIdx) >= 0
        ? ctrlDirs[Math.max(0, dragMode === 'vertex' ? dragVertex : hoverIdx)] : { x:0, y:1, z:0 };

      if (useGL) {
        gl.useProgram(prog);
        gl.uniform2f(loc.uRes, canvas.width, canvas.height);
        gl.uniform1f(loc.uTime, tSec);
        gl.uniform2f(loc.uRot, yaw, pitch);
        gl.uniform3f(loc.uLight, light.x, light.y, light.z);
        gl.uniform1f(loc.uAmp, amp);
        gl.uniform1f(loc.uBeat, beat);
        gl.uniform1f(loc.uBeatHz, 1 / BEAT_T);     // 心跳频率驱动外层涌浪相位
        gl.uniform1f(loc.uSpinEnergy, spinEnergy); // 旋转能量激发物理扰动涟漪
        gl.uniform1f(loc.uDizzy, dizzyEnergy);     // 晕眩能量激发蚊香圈眼
        gl.uniform2f(loc.uGaze, gaze.x, gaze.y);   // v14 眼睛跟随鼠标方向
        gl.uniform1f(loc.uGazeAmt, gazeAmt);       // v14 跟随权重（进出渐隐）
        gl.uniform1fv(loc.uP, pArr());
        gl.uniform3fv(loc.uCtrl, ctrlArr);
        gl.uniform3fv(loc.uBase, BASE);
        gl.uniform3fv(loc.uSpec, SPEC);
        gl.uniform3fv(loc.uGel, GEL);
        gl.uniform3fv(loc.uCore, CORE);
        gl.uniform3f(loc.uTouchDir, td.x, td.y, td.z);
        gl.uniform1f(loc.uTouchAmt, touchAmt);
        gl.uniform1f(loc.uHit, pulseT >= 0 ? (1 - pulseT) : 0);
        gl.uniform1f(loc.uJump, jumpY);
        gl.clearColor(0,0,0,0); gl.clear(gl.COLOR_BUFFER_BIT);
        gl.drawArrays(gl.TRIANGLES, 0, 6);
      } else {
        drawFallback(tSec, amp, beat);
      }
      updateScreens();
      raf = root.requestAnimationFrame(frame);
    }

    // 无 DOM 手柄：仅计算投影坐标供命中检测 / 验证脚本使用。
    function updateScreens() {
      lastScreens = [];
      for (var i = 0; i < N; i++) {
        var s = projectCtrl(i);
        lastScreens.push({ key: axes[i].key, idx: i, x: s.x, y: s.y, z: s.z, facing: s.facing });
      }
      canvas.style.cursor = dragMode === 'orbit' ? 'grabbing' : (hoverIdx >= 0 ? 'ns-resize' : 'grab');
    }
    raf = root.requestAnimationFrame(frame);

    // ---- 交互（直接摸表面，无可见圆点）----
    var lastX = 0, lastY = 0, startY = 0, startVal = 0;
    var downX = 0, downY = 0, downT = 0, moved = false;
    function nowMs() { return (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now(); }
    function localPos(ev) { var r = canvas.getBoundingClientRect(); return { x: ev.clientX - r.left, y: ev.clientY - r.top }; }
    function nearestVertex(p) {
      var best = -1, bd = 24; // 交点附近 24px 视为「摸到控制点」
      for (var i = 0; i < lastScreens.length; i++) {
        var d = Math.hypot(lastScreens[i].x - p.x, lastScreens[i].y - p.y);
        if (d < bd) { bd = d; best = i; }
      }
      return best;
    }
    function trackLight(p) {
      lightAuto = false;
      light.x = clamp((p.x - W/2)/(W/2), -1, 1)*0.85;
      light.y = clamp(-(p.y - H/2)/(H/2), -1, 1)*0.85;
      light.z = 0.85;
      gaze.x = clamp((p.x - W/2)/(W/2), -1, 1);  // v14 眼睛跟随：与追光同源，方向保留正负
      gaze.y = clamp(-(p.y - H/2)/(H/2), -1, 1);
      gazeInside = true;
    }
    function onDown(ev) {
      ev.preventDefault();
      canvas.setPointerCapture(ev.pointerId); canvas.focus();
      var p = localPos(ev); lastX=p.x; lastY=p.y; startY=p.y;
      downX = p.x; downY = p.y; downT = nowMs(); moved = false;
      var v = nearestVertex(p);
      if (v >= 0) { dragMode='vertex'; dragVertex=v; startVal=values[axes[v].key]; }
      else dragMode='orbit';
      inertiaX = 0; inertiaY = 0; returning = false; lastMoveT = nowMs(); // 抓住即刹停旧惯性
      canvas.classList.add('det-rose-dragging');
    }
    function onMove(ev) {
      var p = localPos(ev); trackLight(p);
      if (!dragMode) { hoverIdx = nearestVertex(p); return; }
      if (Math.hypot(p.x - downX, p.y - downY) > 6) moved = true;
      if (dragMode === 'orbit') {
        var dx = (p.x - lastX)*0.012, dy = (p.y - lastY)*0.012;
        yaw += dx;
        pitch = clamp(pitch + dy, -1.35, 1.35);
        // v14 指数平滑估角速度（rad/s），松手后续转；钳位 ±3.5 防甩飞（约半圈内自然停下）
        var tm = nowMs(), mdt = clamp((tm - lastMoveT)/1000, 0.008, 0.05);
        lastMoveT = tm;
        inertiaX = clamp(inertiaX*0.45 + (dx/mdt)*0.55, -3.5, 3.5);
        inertiaY = clamp(inertiaY*0.45 + (dy/mdt)*0.55, -3.5, 3.5);
      } else if (dragMode === 'vertex') {
        var a = axes[dragVertex];
        var deltaN = (startY - p.y) / Math.max(90, H*0.9);
        var raw = a.min + (nv(dragVertex) + deltaN) * (a.max - a.min);
        values[a.key] = clamp(roundTo(raw, a.step || 0.01), a.min, a.max);
      }
      lastX = p.x; lastY = p.y;
    }
    function onUp(ev) {
      if (!dragMode) return;
      var tap = !moved && (nowMs() - downT) < 320; // 轻点 = 点击跳跃
      if (dragMode === 'vertex') emit(dragVertex);
      else if (tap) {
        // v15 点击史莱姆 → 上下跳跳（给一个向上初速度，物理回弹）
        jumpV = 3.2; jumpY = Math.max(jumpY, 0.001);
        inertiaX = 0; inertiaY = 0; returning = false;
      } else {
        // v15 拖拽后启用「匀速回正到正面」；记录松手方向供回正起始朝向参考
        returning = true;
      }
      dragMode = null; dragVertex = -1;
      canvas.classList.remove('det-rose-dragging');
      try { canvas.releasePointerCapture(ev.pointerId); } catch(_){}
    }
    function nv(i) { var a=axes[i]; return clamp((values[a.key]-a.min)/(a.max-a.min||1),0,1); }
    function emit(i) { if (opts.onChange) opts.onChange(axes[i].key, values[axes[i].key], values); }
    function onLeave() { hoverIdx = -1; gazeInside = false; if (!dragMode) lightAuto = true; }

    canvas.addEventListener('pointerdown', onDown);
    canvas.addEventListener('pointermove', onMove);
    canvas.addEventListener('pointerup', onUp);
    canvas.addEventListener('pointercancel', onUp);
    canvas.addEventListener('pointerleave', onLeave);

    var kbVertex = 0;
    function nudge(i, dir) {
      var a = axes[i];
      values[a.key] = clamp(roundTo(values[a.key] + dir*(a.step||0.01)*2, a.step||0.01), a.min, a.max);
      emit(i);
    }
    canvas.addEventListener('keydown', function (ev) {
      var k = ev.key;
      if (k==='ArrowLeft') yaw-=0.12;
      else if (k==='ArrowRight') yaw+=0.12;
      else if (k==='ArrowUp'){ if(ev.shiftKey) nudge(kbVertex,+1); else pitch=clamp(pitch-0.12,-1.35,1.35); }
      else if (k==='ArrowDown'){ if(ev.shiftKey) nudge(kbVertex,-1); else pitch=clamp(pitch+0.12,-1.35,1.35); }
      else if (k==='Tab'){ kbVertex=(kbVertex+(ev.shiftKey?-1:1)+N)%N; }
      else return;
      ev.preventDefault();
    });

    function setValues(obj){ Object.keys(obj||{}).forEach(function(k){ if(k in values) values[k]=obj[k]; }); }
    function getValues(){ return JSON.parse(JSON.stringify(values)); }
    function pulse(){ pulseT = 0; }
    function rotate(dx,dy){ yaw+=dx||0; pitch=clamp(pitch+(dy||0),-1.35,1.35); inertiaX=0; inertiaY=0; returning=true; }
    function refreshTheme(){ applyTheme(); }
    function getVertexScreens(){ return lastScreens.map(function(s){return {key:s.key,idx:s.idx,x:s.x,y:s.y,z:s.z,facing:s.facing};}); }
    function getVitals(){ return { beatPeriod: BEAT_T, bpm: 60/BEAT_T, beatHz: 1/BEAT_T, breathPeriod: 4.2, spinEnergy: spinEnergy, dizzyEnergy: dizzyEnergy, waveDrivenByBeat: true, layers: 3, droplets: 6, dropletBound: 0.26, eyes: 2, eyeStyle: 'yellow-ring', dizzyStyle: 'twin-spiral', eyeSize: { halfW: 0.088, halfH: 0.170 }, gaze: { x: +gaze.x.toFixed(3), y: +gaze.y.toFixed(3), amount: +gazeAmt.toFixed(3) }, inertia: { x: +inertiaX.toFixed(3), y: +inertiaY.toFixed(3), returnSpeed: RETURN_SPEED, returning: returning, home: { yaw: HOME_YAW, pitch: HOME_PITCH } }, jump: { y: +jumpY.toFixed(4), v: +jumpV.toFixed(4) }, yaw: yaw, pitch: pitch }; }
    function destroy(){
      destroyed = true;
      if (raf) root.cancelAnimationFrame(raf);
      if (ro) ro.disconnect(); else root.removeEventListener('resize', resize);
      if (canvas.parentNode) canvas.parentNode.removeChild(canvas);
    }
    return {
      canvas: canvas, useWebGL: useGL,
      setValues: setValues, getValues: getValues, pulse: pulse,
      rotate: rotate, refreshTheme: refreshTheme,
      getVertexScreens: getVertexScreens, getVitals: getVitals, destroy: destroy,
    };
  }

  root.RoseChart = { create: create };
})(typeof globalThis !== 'undefined' ? globalThis : this);
