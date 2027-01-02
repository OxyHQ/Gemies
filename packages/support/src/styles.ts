/**
 * The widget's stylesheet. It lives inside a Shadow root, so nothing here reaches the host page and
 * nothing of the host's rules reach it; `:host { all: initial }` also stops inherited properties
 * (font, colour, direction) from crossing the boundary. The accent comes in as `--accent` and
 * `--on-accent`, set through the CSSOM (which a strict page CSP allows, unlike a `style` attribute).
 */
export const STYLES = `
:host{all:initial}
*,*::before,*::after{box-sizing:border-box}
[hidden]{display:none!important}
.root{--bg:#fff;--fg:#14171f;--muted:#5b6475;--line:#dde1ea;--soft:#f3f5f9;--bubble:#eef1f7;--danger:#b42318;--ok:#067647;
  position:fixed;bottom:20px;z-index:2147483000;font:14px/1.45 system-ui,-apple-system,"Segoe UI",Roboto,"Noto Sans",sans-serif;color:var(--fg);
  -webkit-text-size-adjust:100%}
.root[data-position=bottom-right]{right:20px}
.root[data-position=bottom-left]{left:20px}
@media (prefers-color-scheme:dark){.root{--bg:#161a22;--fg:#eceff5;--muted:#a3adbf;--line:#2b3240;--soft:#1e232d;--bubble:#252b37;--danger:#ff8a80;--ok:#6ce9a6}}
.launcher{position:relative;display:flex;align-items:center;justify-content:center;width:56px;height:56px;border:0;border-radius:50%;
  background:var(--accent);color:var(--on-accent);cursor:pointer;font:inherit}
.launcher:focus-visible,.btn:focus-visible,.icon:focus-visible,textarea:focus-visible,input:focus-visible,.link:focus-visible{outline:3px solid var(--accent);outline-offset:2px}
.launcher svg{width:26px;height:26px}
.badge{position:absolute;top:2px;right:2px;width:14px;height:14px;border-radius:50%;background:var(--danger);border:2px solid var(--bg)}
.tooltip{position:absolute;bottom:64px;white-space:nowrap;max-width:min(280px,80vw);overflow:hidden;text-overflow:ellipsis;padding:6px 10px;border-radius:8px;
  background:var(--fg);color:var(--bg);font-size:13px;opacity:0;pointer-events:none;transition:opacity .15s}
.root[data-position=bottom-right] .tooltip{right:0}
.root[data-position=bottom-left] .tooltip{left:0}
.launcher:hover+.tooltip,.launcher:focus-visible+.tooltip{opacity:1}
.root[data-open=true] .tooltip{display:none}
.panel{position:absolute;bottom:68px;display:flex;flex-direction:column;width:min(380px,calc(100vw - 24px));height:min(600px,calc(100dvh - 104px));
  background:var(--bg);border:1px solid var(--line);border-radius:16px;overflow:hidden}
.root[data-position=bottom-right] .panel{right:0}
.root[data-position=bottom-left] .panel{left:0}
.panel[hidden]{display:none}
@media (max-width:480px){.root{bottom:12px}.root[data-position=bottom-right]{right:12px}.root[data-position=bottom-left]{left:12px}
  .panel{position:fixed;inset:0;width:auto;height:auto;border:0;border-radius:0}}
.head{display:flex;align-items:center;gap:10px;padding:12px 12px 12px 16px;background:var(--accent);color:var(--on-accent)}
.logo{width:32px;height:32px;border-radius:50%;object-fit:cover;background:rgba(255,255,255,.2)}
.titles{flex:1;min-width:0}
.name{font-weight:600;font-size:15px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.subtitle{font-size:12px;opacity:.9;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.icon{display:flex;align-items:center;justify-content:center;width:36px;height:36px;border:0;border-radius:8px;background:transparent;color:inherit;cursor:pointer}
.icon:hover{background:rgba(127,127,127,.25)}
.icon svg{width:20px;height:20px}
.notice{margin:0;padding:8px 16px;background:var(--soft);border-bottom:1px solid var(--line);font-size:12.5px;color:var(--muted);font-weight:500}
.log{flex:1;overflow-y:auto;padding:14px 16px;display:flex;flex-direction:column;gap:10px;overscroll-behavior:contain}
.msg{max-width:88%;padding:9px 12px;border-radius:14px;white-space:pre-wrap;overflow-wrap:anywhere}
.msg[data-role=assistant]{align-self:flex-start;background:var(--bubble);border-end-start-radius:4px}
.msg[data-role=staff]{align-self:flex-start;background:var(--soft);border:1px solid var(--accent);border-end-start-radius:4px}
.msg[data-role=user]{align-self:flex-end;background:var(--accent);color:var(--on-accent);border-end-end-radius:4px}
.msg a{color:inherit;text-decoration:underline}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
.typing{align-self:flex-start;color:var(--muted);font-size:12.5px}
.card{border:1px solid var(--line);border-radius:12px;padding:10px 12px;background:var(--soft);display:flex;flex-direction:column;gap:8px}
.card h3{margin:0;font-size:13px}
.card dl{margin:0;display:grid;grid-template-columns:auto 1fr;gap:2px 10px;font-size:13px}
.card dt{color:var(--muted)}.card dd{margin:0;overflow-wrap:anywhere}
.actions{display:flex;gap:8px;flex-wrap:wrap}
.state{font-size:12.5px;font-weight:600}
.bar{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:8px 16px;border-top:1px solid var(--line);font-size:13px}
.bar[data-kind=error]{color:var(--danger)}
.challenge{display:flex;justify-content:center}
.btn{display:inline-flex;align-items:center;justify-content:center;min-height:36px;padding:6px 14px;border:1px solid var(--line);border-radius:10px;
  background:var(--bg);color:var(--fg);font:inherit;font-weight:600;cursor:pointer}
.btn[data-primary=true]{background:var(--accent);border-color:var(--accent);color:var(--on-accent)}
.btn:disabled{opacity:.55;cursor:default}
.link{padding:0;border:0;background:none;color:inherit;font:inherit;text-decoration:underline;cursor:pointer;text-align:start}
.composer{display:flex;align-items:flex-end;gap:8px;padding:10px 12px;border-top:1px solid var(--line)}
textarea,input{width:100%;font:inherit;color:var(--fg);background:var(--bg);border:1px solid var(--line);border-radius:10px;padding:8px 10px}
textarea{resize:none;max-height:120px}
.send{flex:none;width:40px;height:40px;border:0;border-radius:50%;background:var(--accent);color:var(--on-accent);cursor:pointer;display:flex;align-items:center;justify-content:center}
.send:disabled{opacity:.5;cursor:default}
.send svg{width:18px;height:18px}
[dir=rtl] .send svg{transform:scaleX(-1)}
.contents{display:contents}
.foot p{margin:0}
.foot{display:flex;flex-direction:column;gap:6px;padding:8px 16px 12px;font-size:12.5px;color:var(--muted)}
.handoff{display:flex;flex-direction:column;gap:10px;padding:14px 16px;border-top:1px solid var(--line);overflow-y:auto}
.handoff p{margin:0}
.handoff label{font-weight:600;display:block;margin-bottom:4px}
.field-error{color:var(--danger);font-size:12.5px;margin-top:4px}
.ok{color:var(--ok);font-weight:600}
@media (prefers-reduced-motion:reduce){.tooltip{transition:none}}
`;
