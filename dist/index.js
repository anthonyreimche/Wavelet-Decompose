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
var i = "wavelet-decompose", a = `${i}.layers`, o = Array.from({ length: 7 }, (e, t) => `scale${t + 1}`), s = ["scales", ...o], c = "draws", l = "view", u = (e) => `${a}.${e}`, d = (e) => typeof e == "number" && Number.isFinite(e), f = (e, t) => Math.min(Math.max(e, t.min), t.max);
function p(n) {
	let r = n[u("scales")];
	return {
		scales: d(r) ? f(Math.round(r), t.scales) : e.scales,
		opacity: o.map((r, i) => {
			let a = n[u(r)];
			return d(a) ? f(a, t.opacity) : e.opacity[i];
		})
	};
}
function m(e) {
	let t = { [u("scales")]: e.scales };
	return o.forEach((n, r) => t[u(n)] = e.opacity[r]), t[u(c)] = n(e), t;
}
function h(e) {
	if (!s.some((t) => u(t) in e) && !(u("draws") in e)) return null;
	let t = n(p(e));
	return e[u("draws")] === t ? null : { [u(c)]: t };
}
var g = () => m(e);
function _(e, t) {
	return t === 0 ? null : {
		[u(l)]: t,
		[u(c)]: r(e, t)
	};
}
//#endregion
//#region src/rt.ts
var v, y;
function b(e) {
	y = e, v = e.react;
}
//#endregion
//#region src/glsl.ts
var x = "\nfloat wdUlp(float v) {\n  highp int e = ((floatBitsToInt(v) >> 23) & 255) - 127;\n  return intBitsToFloat((max(e - 10, -24) + 127) << 23);\n}\nfloat wdHalfRound(float v) {\n  float x = clamp(v, -65504.0, 65504.0);\n  float q = wdUlp(x);\n  return roundEven(x / q) * q;\n}\nvec4 wdHalf4(vec4 v) { return vec4(wdHalfRound(v.x), wdHalfRound(v.y), wdHalfRound(v.z), wdHalfRound(v.w)); }\n", S = x, C = `${x}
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
float wdOpacity(int k) { return (${o.map((e, t) => t < 6 ? `k == ${t} ? ${e} : ` : e).join("")}) / 100.0; }
float wdChange(float prev, float next, int k) {
  if (view != 0) return (view < 0 || k + 1 == view ? (view < 0 ? -1.0 : 1.0) : 0.0) * (prev - next);
  float o = wdOpacity(k);
  if (o == 1.0) return 0.0;
  if (o < 1.0) return wdToSrgb(mix(wdToLinear(next), wdToLinear(prev), o)) - prev;
  return wdToSrgb(mix(wdToLinear(prev), wdToLinear(2.0 * prev - next), o - 1.0)) - prev;
}
`, w = "\nc = wdHalf4(vec4(fetchInput(ivec2(gl_FragCoord.xy)).rg, 0.0, 0.0));\n", T = "\nvec4 wdNext = wdBlur(ivec2(gl_FragCoord.xy), uPassIndex);\nvec2 wdDelta = vec2(wdChange(c.x, wdNext.x, uPassIndex), wdChange(c.y, wdNext.y, uPassIndex));\nc = wdHalf4(vec4(wdNext.xy, c.zw + wdDelta));\n", E = "\nc = wdHalf4(vec4(fetchInput(ivec2(gl_FragCoord.xy)).b, 0.0, c.zw));\n", D = "\nvec4 wdNext = wdBlur(ivec2(gl_FragCoord.xy), uPassIndex);\nfloat wdDelta = c.y + wdChange(c.x, wdNext.x, uPassIndex);\nc = wdHalf4(uPassIndex == uPassCount - 1 ? vec4(c.zw, wdDelta, 1.0) : vec4(wdNext.x, wdDelta, c.zw));\n", O = [...o, "view"], k = [
	{
		name: "red and green: start",
		glsl: w,
		helpers: S,
		maxDraws: 1,
		keys: []
	},
	{
		name: "red and green: levels",
		glsl: T,
		helpers: C,
		maxDraws: 7,
		keys: O
	},
	{
		name: "blue: start",
		glsl: E,
		helpers: S,
		maxDraws: 1,
		keys: []
	},
	{
		name: "blue: levels",
		glsl: D,
		helpers: C,
		maxDraws: 7,
		keys: O
	}
], A = "\nif (draws > 0) {\n  c = view > 0 ? 0.5 + stageResult : c + stageResult;\n}\n", j = (e) => `Scale ${e}`, M = {
	key: "scales",
	glslType: "int",
	default: e.scales,
	range: t.scales,
	label: "Scales"
}, N = o.map((n, r) => ({
	key: n,
	glslType: "float",
	default: e.opacity[r],
	range: t.opacity,
	label: j(r + 1)
})), P = {
	key: c,
	glslType: "int",
	default: 0
}, F = {
	key: l,
	glslType: "int",
	default: 0
}, I = new Map([
	M,
	...N,
	P,
	F
].map((e) => [e.key, e])), L = (e) => {
	let t = I.get(e);
	if (!t) throw Error(`no uniform ${e}`);
	return t;
};
function R() {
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
		glsl: A,
		uniforms: [...I.values()],
		passes: k.map((e) => ({
			channels: 4,
			glsl: e.glsl,
			helpers: e.helpers,
			iterations: {
				key: c,
				max: e.maxDraws
			},
			uniforms: e.keys.map(L)
		})),
		dormantWhen: { [c]: 0 },
		mask: { maskable: !0 }
	};
}
//#endregion
//#region src/Panel.tsx
var z = "Wavelet Decompose", B = "How many sizes of detail the photo splits into. Scale 1 is the finest; each scale after it holds detail twice the size, and the residual keeps what is coarser still.", V = (e) => `Detail about ${2 ** e} px across in the full-size photo. 0% removes it, 100% keeps it, 200% doubles it.`, H = "What the canvas shows: the result, one scale on its own as a grey detail layer, or the residual left once every scale is taken away. Shown here only; the edit keeps the result.", U = {
	value: "0",
	label: "Result"
}, W = {
	value: "-1",
	label: "Residual"
}, G = (e) => ({
	value: String(e),
	label: j(e)
});
function K() {
	let { Slider: r } = y.components, { Field: i, Select: a, Stack: s } = y.ui, l = y.develop.useParamScope(), d = p(l.getParams()), f = l.maskId !== null, [m, h] = v.useState(0), g = m > d.scales ? 0 : m;
	v.useEffect(() => {
		m !== g && h(g);
	}, [m, g]), v.useEffect(() => {
		f || y.develop.setViewValues(_(d, g));
	}, [
		f,
		g,
		d.scales
	]), v.useEffect(() => {
		if (!f) return () => y.develop.setViewValues(null);
	}, [f]);
	let b = (e, t) => {
		let r = p(l.getParams()), i = e === "scales" ? {
			...r,
			scales: t
		} : {
			...r,
			opacity: r.opacity.map((n, r) => o[r] === e ? t : n)
		};
		l.setParams({
			[u(e)]: t,
			[u(c)]: n(i)
		});
	};
	return /* @__PURE__ */ v.createElement(s, {
		gap: 6,
		style: { padding: 8 }
	}, /* @__PURE__ */ v.createElement("div", { title: B }, /* @__PURE__ */ v.createElement(r, {
		label: "Scales",
		value: d.scales,
		min: t.scales.min,
		max: t.scales.max,
		step: t.scales.step,
		defaultValue: e.scales,
		onChange: (e) => b("scales", e),
		onCommit: () => l.commit(`${z}: Scales`)
	})), f ? null : /* @__PURE__ */ v.createElement(i, { label: "Show" }, /* @__PURE__ */ v.createElement(a, {
		ariaLabel: "Show",
		title: H,
		value: String(g),
		options: [
			U,
			...Array.from({ length: d.scales }, (e, t) => G(t + 1)),
			W
		],
		onChange: (e) => h(Number(e))
	})), o.slice(0, d.scales).map((n, i) => /* @__PURE__ */ v.createElement("div", {
		key: n,
		title: V(i + 1)
	}, /* @__PURE__ */ v.createElement(r, {
		label: j(i + 1),
		value: d.opacity[i],
		min: t.opacity.min,
		max: t.opacity.max,
		step: t.opacity.step,
		defaultValue: e.opacity[i],
		onChange: (e) => b(n, e),
		onCommit: () => l.commit(`${z}: ${j(i + 1)}`)
	}))));
}
//#endregion
//#region src/index.tsx
var q = `${i}.panel`, J = null;
function Y() {
	let e = y.stores.useDevelopStore.getState();
	e.setDynParams(g()), e.commitEdit("Wavelet Decompose reset");
}
function X(e) {
	b(e), e.registerProcessingStage(R()), e.registerPanel({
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
			let r = n.bag ? h(n.bag) : null;
			r && e.updateMaskBag(n.id, r);
		}
		if (e.paramBag === t.paramBag) return;
		let n = h(e.paramBag);
		n && e.setDynParams(n);
	});
}
function Z() {
	J?.(), J = null;
}
//#endregion
export { q as PANEL_ID, X as activate, Z as deactivate };

//# sourceMappingURL=index.js.map