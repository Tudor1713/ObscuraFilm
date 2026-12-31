# 暗盒 · ObscuraFilm

[下载 Windows 2.0.1](https://github.com/Tudor1713/ObscuraFilm/releases/download/v2.0.1/ObscuraFilm-2.0.1-win-x64.exe) · [macOS 1.1.0](https://github.com/Tudor1713/ObscuraFilm/releases/tag/v1.1.0-macos.1) · [胶片引擎](#胶片引擎) · [本机存储](#数据在哪)

把一次旅行装进一卷 35 mm 胶片。沿着木架找出那卷照片，抽出底片，在灯箱上慢慢向右拉。选中一格，黑白影像就会从你点到的位置开始显色。换一卷胶片，同一片天空的颜色和颗粒也会跟着变。

![暗盒的胶卷柜，窗光照在两层木架和十二卷胶片上](docs/shelf.jpg)

*An offline desktop album for photos and video. Pull a roll from the shelf, browse the strip, and develop a frame in the darkroom with SpektraLab’s spectral film engine.*

## 第一卷

| 装片与看片 | 选择胶片 |
| --- | --- |
| ![灯箱上抽出的连续底片](docs/roll.jpg) | ![在看片台切换胶片](docs/picker.jpg) |
| 把照片和视频拖进同一卷。用滚轮或方向键移动底片，按回车放大。 | 选择「原色」或 25 种胶片之一，拖动浓度比较色调和颗粒。每卷单独记住设置。 |

![暗房中放大的日落照片，底部为同卷的相邻画面](docs/lightbox.jpg)

照片先用色表预览，再由 [SpektraLab](https://github.com/JamesQiu2005/SpektraLab) 完成渲染。放大后可以看暗部颗粒和亮部光晕，按住画面查看原图。视频播放时实时应用色表和颗粒、光晕近似效果。

## 选择平台

| 平台 | 发行版本 | 内容 |
| --- | --- | --- |
| Windows 10 / 11 x64 | [2.0.1 安装包](https://github.com/Tudor1713/ObscuraFilm/releases/tag/v2.0.1) | 当前主分支的胶卷柜、灯箱、暗房与原生引擎 |
| Apple 芯片 · macOS 15+ | [1.1.0 DMG 与 Mac 源码](https://github.com/Tudor1713/ObscuraFilm/releases/tag/v1.1.0-macos.1) | 独立的 ARM64 / Metal 版本，保留 1.x 的相册交互 |

Windows 双击 EXE 安装。Mac 打开 DMG，把「暗盒」拖进「应用程序」。Mac 开发者请下载同页的 `ObscuraFilm-macOS-source.zip`，按照其中的 `README-macOS.md` 构建。Windows 安装包未签名，Mac 版本使用本地签名。

## 能做什么

- **胶卷柜**：十二卷写实的品牌暗盒（Gold 200、Velvia、HP5、CineStill 800T、Portra 400、Tri-X……），立在有窗光和树影的橡木搁板上；按住可以拿在手里转着看，名签可改名，每卷 36 张。
- **装片**：把照片或视频拖到胶卷上即可装入；支持 JPEG / PNG / HEIC（含 Display P3）和常见视频（H.264 / HEVC）。竖图、竖视频占半格，画面永远是正的。
- **抽片**：开卷后灯箱亮起，滚轮、拖动或方向键把底片从片口抽出、卷回；片边印着胶片型号、格号和视频时长。
- **暗房**：点一格放大，照片以黑白呈现，再点一下，药水从点击处漫开，显影成彩色，再点回到黑白。滚轮以光标为中心放大到 6 倍，按住看原图，左右拖动翻页。视频打开自动播放。
- **胶片模拟**：25 种胶片（彩色负片、反转片、电影胶片、黑白）加「原色」。每卷有自己的胶片和「浓度」滑条（0 = 原片，100 = 整张都是胶片成片）。照片由 SpektraLab 引擎渲染（颗粒、光晕、散射、成色剂耦合、相纸、眩光），每种胶片按自己的特性曲线定标过，夜景还是夜景，白墙还是白墙；渲染好之前先用同一条曲线烘焙的 33³ 色表即时预览；视频逐帧实时套色表，加上按引擎实测的颗粒和光晕近似。底片的片基颜色和片边字样也会跟着胶片变。
- **录屏**：标题栏的小圆点或 `Ctrl+Shift+R` 录下软件画面和音效（MP4），录制按钮本身不会出现在成片里。
- **键盘**：书架上方向键选卷、回车开卷；胶片上左右键换格、回车放大；`Esc` 逐层返回。
- 所有照片只存在本机（IndexedDB），不联网。

## 运行

需要 Windows 10/11、Node.js 20+。

```bash
npm install
npm start
```

### 胶片引擎

仓库已内置 SpektraLab 的原生渲染器（`build/runtime/spektralab/spektralab-host.exe` 及其引擎数据，GPL-3.0，源码版本与许可见 [SOURCE.md](build/runtime/spektralab/SOURCE.md)），克隆后直接可用。它需要支持 Vulkan 的显卡驱动；跑不起来时软件照常运行，胶片效果退回色表预览（只有色调，没有颗粒与光晕）。

想换用别的 SpektraLab 版本：把它放在本项目旁边、文件夹名为 `spektralab`，或设置环境变量 `SPEKTRALAB_DIR` 指向它；`npm run pack` 会用它刷新内置的那份。

### 打包

```bash
npm run pack
```

生成 `dist/暗盒-win32-x64/暗盒.exe`，引擎和它需要的数据、许可证一起放进 `resources/spektralab/`。

```bash
npm run dist
```

生成给别人用的安装包 `dist/release/ObscuraFilm-<版本>-win-x64.exe`，不带本机的 `local.json`。

### 本机设置

项目根目录可放一个 `local.json`（已在 `.gitignore` 中）：

```json
{ "recordingsDir": "D:/录屏/暗盒" }
```

录屏默认保存到「视频\暗盒录屏」；也可用环境变量 `ANHE_REC_DIR` 指定。

## 数据在哪

- 胶卷、照片、改名：`%APPDATA%\暗盒` 下的 IndexedDB。
- SpektraLab 渲染好的成片缓存：`%APPDATA%\暗盒\lab`（约 2 GB 封顶，旧的先删）。

## 开发

- `app/`：渲染进程。`js/app.js` 场景与交互，`room.js` 房间（窗光、树影、墙、搁板、灯箱），`prologue.js` 开场（声音是 `opening.ogg`，按它的时间表混好，由 `sound.js` 跟着画面放），`film.js` 胶片几何与着色器，`canister.js` / `stocks.js` 暗盒与标签，`lightbox.js` / `grade.js` 放大与显影，`glsl.js` 共用的调色函数，`sims.js` 胶片列表与色表，`prints.js` 向引擎要成片，`store.js` 存储，`heic.js` HEIC 解码，`recorder.js` 录屏。
- `main.js` / `preload.js`：主进程（`anhe://` 协议、录屏、标题栏）；`lab.js`：SpektraLab 引擎进程、渲染队列与缓存。
- `build/runtime/spektralab/`：内置的 SpektraLab 渲染器与引擎数据（第三方，GPL-3.0）。
- `tools/capture.js`：无头截图测试脚本；`tools/spektralab/bake.py`：给胶片定标并烘焙 `app/luts` 的色表；`tools/fetch-demo.sh`：下载示例照片。

## 许可

本项目以 [GNU GPL v3](LICENSE) 发布。

- 内置的 SpektraLab 渲染器（`build/runtime/spektralab/`）来自 [JamesQiu2005/SpektraLab](https://github.com/JamesQiu2005/SpektraLab) 提交 `2ca735a`，GPL-3.0，未作修改；对应源码与第三方许可见 [SOURCE.md](build/runtime/spektralab/SOURCE.md)。

- `app/luts/*.png` 由 SpektraLab 引擎和 [spektrafilm](https://github.com/andreavolpato/spektrafilm) 的胶片光谱数据生成，按 **CC BY-SA 4.0** 提供，详见 [app/luts/NOTICE.md](app/luts/NOTICE.md)。
- 示例照片来自 Unsplash，按 Unsplash License 使用，作者见 [app/demo/CREDITS.md](app/demo/CREDITS.md)。
- three.js（MIT）、libheif-js（LGPL-3.0）、Archivo / IBM Plex Mono / Instrument Serif / Noto Sans SC / Noto Serif SC 字体（SIL OFL 1.1）等第三方组件见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
- Kodak、Fujifilm、Ilford、CineStill、Lomography、Agfa、乐凯等名称和胶卷包装是各自所有者的商标，此处仅用于说明所模拟的胶片，与这些公司无关。
