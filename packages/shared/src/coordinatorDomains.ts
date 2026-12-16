import type { SpecialistRole } from "./coordinatorSpecialists.ts";

interface Rule {
  readonly name: string;
  readonly matches: RegExp;
  readonly check: string;
  readonly visual?: string;
  readonly engineering?: string;
}

// Only authored guidance is injected. A match must never splice untrusted task text into instructions.
const rules: ReadonlyArray<Rule> = [
  {
    name: "Modeling",
    matches:
      /建模|布线|拓扑|网格|三维角色|角色模型|二次元角色|雕刻|\b(?:3d|blender|mesh|topology|sculpting|\.blend)\b/iu,
    check:
      "Keep one editable master and writer for geometry, scripts and scene. Check silhouette, scale and topology.",
    visual:
      "Judge silhouette, proportions, expression and shape across angles before small details.",
    engineering:
      "Inspect a copy for scale, topology, normals and deformation. Do not regenerate the master.",
  },
  {
    name: "Reference fidelity",
    matches:
      /原画|还原度|美术还原|二次元角色|参考图|五官|神态|发型|眼神|发束|刘海|角色立绘|\b(?:reference (?:art|image|sheet)|likeness|character design|concept art)\b/iu,
    check:
      "Compare reference and actual renders in matched views and poses. Ask for independent critique before committing style.",
    visual:
      "State where identity, expression, shape or palette diverge from the reference. Compare matched views.",
    engineering:
      "Preserve camera, pose and exposure across comparison outputs. Keep candidates separate.",
  },
  {
    name: "Motion",
    matches:
      /动画|骨骼|绑骨|绑定骨架|蒙皮|权重绘制|动作曲线|动作自然|动作过渡|接地检测|穿模|招手|\b(?:animation|rigging|skinning|keyframes?|motion capture|inverse kinematics)\b/iu,
    check:
      "Inspect continuous playback, transitions, weight, contacts and deformation. Stills cannot establish motion quality.",
    visual:
      "Watch playback for timing, balance, stiffness and contact. State when only stills are available.",
    engineering:
      "Sample joint continuity, ground contact and intersections over time. Report sample rate and gaps.",
  },
  {
    name: "Materials",
    matches:
      /着色器|材质|光影|光照|贴图|渲染管线|发丝高光|\b(?:shaders?|materials?|lighting|textures?|render pipeline|pbr)\b/iu,
    check:
      "Test color, highlights and transparency in the target renderer under comparable lighting.",
    visual:
      "Assess material separation, highlights, edges and translucency under matched lighting.",
    engineering: "Compare shader cost and texture formats on the same renderer and settings.",
  },
  {
    name: "Engine",
    matches: /游戏引擎|预制体|引擎导入|引擎集成|\b(?:unity|unreal|godot|prefabs?|urp|hdrp)\b/iu,
    check:
      "One editor owner. Verify actual import, references and playback on the requested pipeline and platform.",
    visual:
      "Distinguish engine captures from offline renders and identify missing in-engine evidence.",
    engineering:
      "Use isolated imports or read-only checks. Keep another owner's editor and scene untouched.",
  },
  {
    name: "Art direction",
    matches:
      /美术|构图|视觉风格|风格统一|配色|色彩搭配|插画|画面层次|\b(?:art direction|art style|illustration|composition|color palette|visual consistency)\b/iu,
    check:
      "Define the focal point, palette and visual hierarchy. Compare actual outputs at their intended size.",
    visual:
      "Identify the focal point and the strongest competing shapes or colors. Recommend the highest-impact change first.",
    engineering:
      "Preserve source assets and output size, color space and framing when preparing comparison sheets.",
  },
  {
    name: "Interface",
    matches:
      /界面|页面|布局|交互|背包|组件样式|截图|排版|适配分辨率|\b(?:ui|ux|layout|screenshots?|accessibility|responsive)\b/iu,
    check:
      "Check real screens, navigation, empty and error states, accessibility and supported sizes.",
    visual:
      "Prioritize readability, hierarchy, affordances and visual consistency in actual screenshots.",
    engineering: "Verify keyboard, touch, loading, error and empty states at supported sizes.",
  },
  {
    name: "Gameplay",
    matches:
      /玩法|战斗|装备|背包|游戏数值|关卡|手感|游戏体验|\b(?:gameplay|combat|inventory|level design|game balance)\b/iu,
    check:
      "Check player goals, feedback, progression, balance and repeatability through a playable path.",
    visual:
      "Separate observable feedback and clarity from gameplay claims that need a playthrough.",
  },
  {
    name: "Debugging",
    matches:
      /故障|并发|死锁|排查|数据异常|复现|崩溃|回归缺陷|\b(?:debug|race condition|concurrency|deadlock|crash|regression|bug)\b/iu,
    check:
      "Reproduce first. Trace state and failure paths, isolate the cause, then test the smallest fix.",
  },
  {
    name: "Performance",
    matches:
      /性能|包体|内存|帧率|卡顿|耗时|\b(?:latency|throughput|profiling|performance|benchmark|fps|memory leak|bundle size)\b/iu,
    check:
      "Measure before and after with matched inputs. Verify quality and actual build size when relevant.",
    visual: "Check comparable outputs for lost detail, legibility, artifacts and frame pacing.",
  },
  {
    name: "Architecture",
    matches:
      /架构|跨模块|协议设计|状态机|数据迁移|\b(?:architecture|protocol design|state machine|migration|cross-module)\b/iu,
    check:
      "Trace ownership, compatibility, failure boundaries and rollback across affected surfaces.",
  },
  {
    name: "Development",
    matches:
      /开发|实现|功能|筛选|重构|接口|服务端|服务器|脚本|工具|\b(?:implement|feature|refactor|api|server|tooling|script|back[ -]?end)\b/iu,
    check:
      "Reuse the existing API, define inputs and errors, scope writes and verify the changed path.",
  },
  {
    name: "Testing",
    matches:
      /自动化测试|单元测试|测试用例|回归测试|集成测试|\b(?:unit tests?|test suite|integration tests?|regression tests?|test automation)\b/iu,
    check:
      "Exercise observable success, failure and recovery. Use isolated fixtures and deterministic completion.",
  },
];

export function domainChecks(text: string, role?: SpecialistRole): ReadonlyArray<string> {
  const brief = text.slice(0, 12_000);
  const result: string[] = [];
  for (const rule of rules) {
    if (!rule.matches.test(brief)) continue;
    const check =
      role === "visual"
        ? rule.visual
        : role === "engineering"
          ? (rule.engineering ?? rule.check)
          : rule.check;
    if (check) result.push("- " + rule.name + ": " + check);
    if (result.length === 6) break;
  }
  return result;
}
