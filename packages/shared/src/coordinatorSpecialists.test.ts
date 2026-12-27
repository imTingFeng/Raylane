import { assert, describe, it } from "@effect/vitest";
import {
  BUILT_IN_COORDINATOR_ROLE_TEMPLATE_CONFIG,
  ProviderInstanceId,
  type CoordinatorConditionalRoute,
} from "@raylane/contracts";
import { domainChecks } from "./coordinatorDomains.ts";
import {
  allowsSpecialistModel,
  hasVisualBinding,
  isReadOnlyDelegate,
  resolveSpecialist,
  specialistCondition,
  specialistRole,
  usesSpecialists,
  visualFeedback,
} from "./coordinatorSpecialists.ts";

const provider = ProviderInstanceId.make("daily");
const main = { instanceId: provider, model: "lead" };
const designer = {
  instanceId: provider,
  model: "critic",
  options: [{ id: "depth", value: "high" }],
};
const worker = { instanceId: provider, model: "engineer" };
const routes: ReadonlyArray<CoordinatorConditionalRoute> = [
  {
    id: "design",
    target: designer,
    condition: "[raylane:visual] Critique reference images",
    enabled: true,
  },
  {
    id: "expert",
    target: { ...main, options: [{ id: "depth", value: "xhigh" }] },
    condition: "[raylane:reasoning] Independent analysis",
    enabled: true,
  },
  {
    id: "developer",
    target: worker,
    condition: "[raylane:engineering] Implement local workflows",
    enabled: true,
  },
];

describe("specialist route resolution", () => {
  it("keeps free-text conditions and never infers a specialist outside Auto or in a legacy template", () => {
    const legacy = [{ ...routes[0]!, condition: "Screenshot review" }];
    assert.isFalse(usesSpecialists(legacy));
    assert.isUndefined(specialistRole("Use [raylane:visual] here"));
    assert.equal(
      specialistCondition("[raylane:visual] UI style", "engineering"),
      "[raylane:engineering] UI style",
    );
    assert.equal(specialistCondition("[raylane:visual] UI style"), "UI style");
    assert.deepEqual(resolveSpecialist({ task: "Review screenshot" }, legacy, true), {
      target: undefined,
    });
    assert.deepEqual(resolveSpecialist({ task: "Review screenshot" }, routes, false), {
      target: undefined,
    });
  });

  it("binds model and options by role, detects conflicts and never picks a disabled role", () => {
    const input = { task: "Compare", role: "compare" as const };
    const expected = {
      target: { providerInstanceId: provider, model: designer.model, options: designer.options },
      role: "visual",
      routeId: "design",
    } as const;
    assert.deepEqual(resolveSpecialist(input, routes, true), expected);
    assert.deepEqual(
      resolveSpecialist({ ...input, target: { options: [] } }, routes, true),
      expected,
    );
    assert.deepEqual(
      resolveSpecialist(input, [...routes, { ...routes[0]!, id: "second" }], true),
      expected,
    );
    assert.property(
      resolveSpecialist({ ...input, target: { model: "engineer" } }, routes, true),
      "error",
    );
    assert.property(resolveSpecialist(input, [{ ...routes[0]!, enabled: false }], true), "error");
    assert.property(resolveSpecialist(input, [], true), "error");
    assert.deepEqual(
      resolveSpecialist({ task: "A hard problem", role: "reasoning" }, routes, true),
      {
        target: {
          providerInstanceId: provider,
          model: main.model,
          options: [{ id: "depth", value: "xhigh" }],
        },
        role: "reasoning",
        routeId: "expert",
      },
    );
  });

  it("routes individual critiques and engineering briefs, preserving mixed production, explicit targets and formal reviews", () => {
    for (const task of [
      "对照原画，评价五官神态和造型",
      "Review the screenshot composition",
      "评估游戏的玩法体验",
    ]) {
      assert.propertyVal(resolveSpecialist({ task }, routes, true), "role", "visual");
    }
    for (const task of [
      "编写批处理工具脚本",
      "增加 UI 接线",
      "Run unit tests",
      "整理日志分析结果",
    ]) {
      assert.propertyVal(resolveSpecialist({ task }, routes, true), "role", "engineering");
    }
    for (const task of [
      "评估原画后修改角色模型和骨骼",
      "实现核心着色器并完成单元测试",
      "Fix a 3D modeling bug",
      "排查复杂并发和跨模块故障",
    ]) {
      assert.deepEqual(resolveSpecialist({ task }, routes, true), { target: undefined });
    }
    const task = "Review the screenshot";
    assert.deepEqual(resolveSpecialist({ task, role: "review" }, routes, true), {
      target: undefined,
    });
    assert.deepEqual(resolveSpecialist({ task, plannedPaths: ["ui.ts"] }, routes, true), {
      target: undefined,
    });
    assert.deepEqual(resolveSpecialist({ task, target: { model: "engineer" } }, routes, true), {
      target: { model: "engineer" },
    });
    assert.propertyVal(
      resolveSpecialist(
        { task, target: { providerInstanceId: provider, model: "critic" } },
        routes,
        true,
      ),
      "role",
      "visual",
    );
  });

  it("keeps local execution and fallback within the opt-in template", () => {
    const template = {
      ...BUILT_IN_COORDINATOR_ROLE_TEMPLATE_CONFIG,
      tierModels: { L0: main, L1: main, L2: worker },
      conditionalRoutes: routes,
    };
    const foreign = { ...main, instanceId: ProviderInstanceId.make("other") };
    assert.isTrue(allowsSpecialistModel(template, designer));
    assert.isTrue(allowsSpecialistModel(template, main));
    assert.isFalse(allowsSpecialistModel(template, foreign));
    assert.isFalse(allowsSpecialistModel(template, { ...main, model: "other-model" }));
    assert.isTrue(allowsSpecialistModel(BUILT_IN_COORDINATOR_ROLE_TEMPLATE_CONFIG, foreign));
    assert.isTrue(hasVisualBinding(routes, designer));
    assert.isFalse(hasVisualBinding(routes, worker));
    assert.isTrue(
      isReadOnlyDelegate({ approvalPolicy: "never", sandboxPolicy: { type: "readOnly" } }),
    );
    assert.isFalse(
      isReadOnlyDelegate({ approvalPolicy: "never", sandboxPolicy: { type: "workspaceWrite" } }),
    );
  });
});

describe("task-specific checks", () => {
  it("marks missing, identical or unlabelled feedback as incomplete without ever approving a result", () => {
    const blind = { kind: "compare", imageCount: 3 } as const;
    const response =
      "[Reference] Rounded silhouette\n[A] Flat highlights\n[B] Soft rim light\n[Choice] tie";
    assert.equal(visualFeedback(blind, null).evidence, "pending");
    assert.equal(visualFeedback(blind, response).evidence, "observations");
    for (const bad of [
      "Looks great!",
      response.replace("[A]", ""),
      response.replace("Soft rim light", "Flat highlights"),
      response.replace("tie", "approved"),
      "NEEDS_EVIDENCE",
    ]) {
      const result = visualFeedback(blind, bad);
      assert.equal(result.evidence, "needs_evidence");
      assert.include(result.text ?? "", "NEEDS_EVIDENCE");
    }
    assert.equal(
      visualFeedback({ kind: "visual", imageCount: 0 }, "Use a muted palette.").evidence,
      "advice",
    );
    assert.equal(
      visualFeedback({ kind: "visual", imageCount: 1 }, "[Image-1] Text is cropped").evidence,
      "observations",
    );
  });

  it("combines applicable domains with a bounded count and no prompt reflection", () => {
    const mixed = domainChecks(
      "二次元角色建模，还原原画，检查骨骼动画、材质、Unity 导入和性能，测试用例 SECRET",
    );
    assert.deepEqual(
      mixed.map((line) => line.split(":")[0]),
      [
        "- Modeling",
        "- Reference fidelity",
        "- Motion",
        "- Materials",
        "- Engine",
        "- Performance",
      ],
    );
    assert.notInclude(mixed.join(" "), "SECRET");
    assert.isEmpty(domainChecks("How are you?"));
    assert.include(domainChecks("评估插画的构图和配色", "visual").join(" "), "Art direction");
    assert.isEmpty(domainChecks("x".repeat(12_000) + " 排查服务器并发异常"));
    assert.include(domainChecks("排查服务器并发异常").join(" "), "Debugging");
    assert.deepEqual(
      domainChecks("增加背包页面装备筛选功能").map((line) => line.split(":")[0]),
      ["- Interface", "- Gameplay", "- Development"],
    );
  });
  it("gives separate evidence checks to creator, critic and tool developer", () => {
    const task = "Blender mesh, reference art and animation";
    assert.include(domainChecks(task).join(" "), "editable master");
    assert.include(domainChecks(task, "visual").join(" "), "only stills");
    assert.include(domainChecks(task, "engineering").join(" "), "Sample joint");
    assert.isEmpty(domainChecks("debug a server crash", "visual"));
  });
});
