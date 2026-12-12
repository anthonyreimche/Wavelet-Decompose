var e = {
	scales: 5,
	opacity: Array(7).fill(100)
}, t = {
	scales: {
		min: 1,
		max: 7,
		step: 1
	},
	opacity: {
		min: 0,
		max: 200,
		step: 1
	}
};
function n(e) {
	for (let t = e.scales; t >= 1; t--) if (e.opacity[t - 1] !== 100) return t;
	return 0;
}
function r(e, t) {
	return t === 0 ? n(e) : t === -1 ? e.scales : Math.min(t, e.scales);
}
//#endregion
//#region src/params.ts
var i = "wavelet-decompose", a = `${i}.layers`, o = Array.from({ length: 7 }, (e, t) => `scale${t + 1}`), s = ["scales", ...o], c = "draws", l = "view", u = (e) => `${a}.${e}`, d = (e) => typeof e == "number" && Number.isFinite(e), f = (e, t) => Math.min(Math.max(e, t.min), t.max), p = (e, t) => f(Math.round(e / t.step) * t.step, t);
function m(n) {
	let r = n[u("scales")];
	return {
		scales: d(r) ? f(Math.round(r), t.scales) : e.scales,
		opacity: o.map((r, i) => {
			let a = n[u(r)];
			return d(a) ? f(a, t.opacity) : e.opacity[i];
		})
	};
}
function h(e) {
	let t = { [u("scales")]: e.scales };
	return o.forEach((n, r) => t[u(n)] = e.opacity[r]), t[u(c)] = n(e), t;
}
function g(e) {
	if (!s.some((t) => u(t) in e) && !(u("draws") in e)) return null;
	let t = n(m(e));
	return e[u("draws")] === t ? null : { [u(c)]: t };
}
var _ = () => h(e);
function v(e, t) {
	return t === 0 ? null : {
		[u(l)]: t,
		[u(c)]: r(e, t)
	};
}
//#endregion
//#region src/rt.ts
var y, b;
function x(e) {
	b = e, y = e.react;
}
//#endregion
//#region src/glsl.ts
var S = "\nfloat wdUlp(float v) {\n  highp int e = ((floatBitsToInt(v) >> 23) & 255) - 127;\n  return intBitsToFloat((max(e - 10, -24) + 127) << 23);\n}\nfloat wdHalfRound(float v) {\n  float x = clamp(v, -65504.0, 65504.0);\n  float q = wdUlp(x);\n  return roundEven(x / q) * q;\n}\nvec4 wdHalf4(vec4 v) { return vec4(wdHalfRound(v.x), wdHalfRound(v.y), wdHalfRound(v.z), wdHalfRound(v.w)); }\n", C = S, w = t.opacity.min.toFixed(1), T = t.opacity.max.toFixed(1), E = `${S}
float wdRadius(int k, vec2 texel, vec2 sourceSize) {
  float source = max(sourceSize.x, sourceSize.y);
  float render = max(1.0 / texel.x, 1.0 / texel.y);
  float r = exp2(float(k));
  return source > 0.0 ? r * render / source : r;
}
ivec2 wdLast(vec2 texel) { return ivec2(floor(1.0 / texel + 0.5)) - 1; }
vec4 wdAt(int x, int y, ivec2 last) { return fetchPrev4(clamp(ivec2(x, y), ivec2(0), last)); }
vec4 wdRow(int x, int y, int whole, float t, ivec2 last) {
  vec4 left = mix(wdAt(x - whole, y, last), wdAt(x - whole - 1, y, last), t);
  vec4 right = mix(wdAt(x + whole, y, last), wdAt(x + whole + 1, y, last), t);
  return 0.5 * wdAt(x, y, last) + 0.25 * (left + right);
}
vec4 wdBlur(ivec2 q, int k) {
  ivec2 last = wdLast(uTexel);
  float r = wdRadius(k, uTexel, uSourceSize);
  int whole = int(floor(r));
  float t = r - float(whole);
  vec4 above = mix(wdRow(q.x, q.y - whole, whole, t, last), wdRow(q.x, q.y - whole - 1, whole, t, last), t);
  vec4 below = mix(wdRow(q.x, q.y + whole, whole, t, last), wdRow(q.x, q.y + whole + 1, whole, t, last), t);
  return 0.5 * wdRow(q.x, q.y, whole, t, last) + 0.25 * (above + below);
}
float wdToLinear(float v) { return v <= 0.04045 ? v / 12.92 : pow((max(v, 0.0) + 0.055) / 1.055, 2.4); }
float wdToSrgb(float v) { return v <= 0.0031308 ? v * 12.92 : 1.055 * pow(max(v, 0.0), 1.0 / 2.4) - 0.055; }
float wdOpacity(int k) { return clamp(${o.map((e, t) => t < 6 ? `k == ${t} ? ${e} : ` : e).join("")}, ${w}, ${T}) / 100.0; }
float wdChange(float prev, float next, int k) {
  if (view != 0) return (view < 0 || k + 1 == view ? (view < 0 ? -1.0 : 1.0) : 0.0) * (prev - next);
  float o = wdOpacity(k);
  if (o == 1.0) return 0.0;
  if (o < 1.0) return wdToSrgb(mix(wdToLinear(next), wdToLinear(prev), o)) - prev;
  return wdToSrgb(mix(wdToLinear(prev), wdToLinear(2.0 * prev - next), o - 1.0)) - prev;
}
`, D = "\nc = wdHalf4(vec4(fetchInput(ivec2(gl_FragCoord.xy)).rg, 0.0, 0.0));\n", O = "\nvec4 wdNext = wdBlur(ivec2(gl_FragCoord.xy), uPassIndex);\nvec2 wdDelta = vec2(wdChange(c.x, wdNext.x, uPassIndex), wdChange(c.y, wdNext.y, uPassIndex));\nc = wdHalf4(vec4(wdNext.xy, c.zw + wdDelta));\n", k = "\nc = wdHalf4(vec4(fetchInput(ivec2(gl_FragCoord.xy)).b, 0.0, c.zw));\n", A = "\nvec4 wdNext = wdBlur(ivec2(gl_FragCoord.xy), uPassIndex);\nfloat wdDelta = c.y + wdChange(c.x, wdNext.x, uPassIndex);\nc = wdHalf4(uPassIndex == uPassCount - 1 ? vec4(c.zw, wdDelta, 1.0) : vec4(wdNext.x, wdDelta, c.zw));\n", j = [...o, "view"], M = [
	{
		name: "red and green: start",
		glsl: D,
		helpers: C,
		maxDraws: 1,
		keys: []
	},
	{
		name: "red and green: levels",
		glsl: O,
		helpers: E,
		maxDraws: 7,
		keys: j
	},
	{
		name: "blue: start",
		glsl: k,
		helpers: C,
		maxDraws: 1,
		keys: []
	},
	{
		name: "blue: levels",
		glsl: A,
		helpers: E,
		maxDraws: 7,
		keys: j
	}
], N = "\nif (draws > 0) {\n  c = view > 0 ? 0.5 + stageResult : c + stageResult;\n}\n", P = (e) => `Scale ${e}`, F = {
	key: "scales",
	glslType: "int",
	default: e.scales,
	range: t.scales,
	label: "Scales"
}, I = o.map((n, r) => ({
	key: n,
	glslType: "float",
	default: e.opacity[r],
	range: t.opacity,
	label: P(r + 1)
})), L = {
	key: c,
	glslType: "int",
	default: 0,
	computed: !0
}, R = {
	key: l,
	glslType: "int",
	default: 0,
	computed: !0
}, z = new Map([
	F,
	...I,
	L,
	R
].map((e) => [e.key, e])), B = (e) => {
	let t = z.get(e);
	if (!t) throw Error(`no uniform ${e}`);
	return t;
};
function V() {
	return {
		id: a,
		name: "Wavelet Decompose",
		phase: "display-adjust",
		priority: 110,
		reads: "current",
		space: {
			encoding: "perceptual",
			primaries: "rec709"
		},
		glsl: N,
		uniforms: [...z.values()],
		passes: M.map((e) => ({
			channels: 4,
			glsl: e.glsl,
			helpers: e.helpers,
			iterations: {
				key: c,
				max: e.maxDraws
			},
			uniforms: e.keys.map(B)
		})),
		computeUniforms: ({ paramBag: e }) => ({
			[c]: n(m(e)),
			[l]: 0
		}),
		dormantWhen: { [c]: 0 },
		mask: { maskable: !0 }
	};
}
//#endregion
//#region src/Panel.tsx
var H = "Wavelet Decompose", U = "How many sizes of detail the photo splits into. Scale 1 is the finest; each scale after it holds detail twice the size, and the residual keeps what is coarser still.", W = "Detail about {size} px across in the full-size photo. 0% removes it, 100% keeps it, 200% doubles it.", G = "What the canvas shows: the result, one scale on its own as a grey detail layer, or the residual left once every scale is taken away. Shown here only; the edit keeps the result.";
function K() {
	let { Slider: r } = b.components, { Field: i, Select: a, Stack: s } = b.ui, l = b.develop.useParamScope(), d = b.i18n.useT(), f = (e) => d("Scale {number}", { number: e }), h = m(l.getParams()), { maskId: g } = l, [_, x] = y.useState(0), S = _ > h.scales ? 0 : _;
	y.useEffect(() => {
		_ !== S && x(S);
	}, [_, S]), y.useEffect(() => {
		b.develop.setViewValues(v(h, S), { maskId: g });
	}, [
		g,
		S,
		h.scales
	]), y.useEffect(() => () => b.develop.setViewValues(null, { maskId: g }), [g]);
	let C = (e, r) => {
		let i = p(r, e === "scales" ? t.scales : t.opacity), a = m(l.getParams()), s = e === "scales" ? {
			...a,
			scales: i
		} : {
			...a,
			opacity: a.opacity.map((t, n) => o[n] === e ? i : t)
		};
		l.setParams({
			[u(e)]: i,
			[u(c)]: n(s)
		});
	};
	return /* @__PURE__ */ y.createElement(s, {
		gap: 6,
		style: g === null ? { padding: 12 } : void 0
	}, /* @__PURE__ */ y.createElement(r, {
		label: d("Scales"),
		title: d(U),
		value: h.scales,
		min: t.scales.min,
		max: t.scales.max,
		step: t.scales.step,
		defaultValue: e.scales,
		onChange: (e) => C("scales", e),
		onCommit: () => l.commit(`${H}: Scales`)
	}), /* @__PURE__ */ y.createElement(i, { label: d("Show") }, /* @__PURE__ */ y.createElement(a, {
		ariaLabel: d("Show"),
		title: d(G),
		value: String(S),
		options: [
			{
				value: "0",
				label: d("Result")
			},
			...Array.from({ length: h.scales }, (e, t) => ({
				value: String(t + 1),
				label: f(t + 1)
			})),
			{
				value: "-1",
				label: d("Residual")
			}
		],
		onChange: (e) => x(Number(e))
	})), /* @__PURE__ */ y.createElement(s, { gap: 2 }, o.slice(0, h.scales).map((n, i) => /* @__PURE__ */ y.createElement(r, {
		key: n,
		label: f(i + 1),
		title: d(W, { size: 2 ** (i + 1) }),
		value: Math.round(h.opacity[i] / t.opacity.step) * t.opacity.step,
		min: t.opacity.min,
		max: t.opacity.max,
		step: t.opacity.step,
		defaultValue: e.opacity[i],
		onChange: (e) => C(n, e),
		onCommit: () => l.commit(`${H}: ${P(i + 1)}`)
	}))));
}
//#endregion
//#region src/index.tsx
var q = `${i}.panel`, J = null;
function Y() {
	let e = b.stores.useDevelopStore.getState();
	e.setDynParams(_()), e.commitEdit("Wavelet Decompose reset", { detail: "All settings" });
}
function X(e) {
	x(e), e.registerProcessingStage(V()), e.registerPanel({
		id: q,
		title: "Wavelet Decompose",
		component: K,
		defaultDock: {
			module: "develop",
			direction: "right",
			width: 280
		},
		modules: ["develop"],
		onReset: Y,
		mask: {
			component: K,
			owns: [...s, c].map(u)
		}
	}), J?.(), J = e.stores.useDevelopStore.subscribe((e, t) => {
		if (e.params.masks !== t.params.masks) for (let n of e.params.masks) {
			if (t.params.masks.some((e) => e.id === n.id && e.bag === n.bag)) continue;
			let r = n.bag ? g(n.bag) : null;
			r && e.updateMaskBag(n.id, r);
		}
		if (e.paramBag === t.paramBag) return;
		let n = g(e.paramBag);
		n && e.setDynParams(n);
	});
}
function Z() {
	J?.(), J = null;
}
//#endregion
export { q as PANEL_ID, X as activate, Z as deactivate };

//# sourceMappingURL=index.js.map