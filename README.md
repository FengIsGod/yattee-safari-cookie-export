# iOS Safari 的 YouTube Cookie 导出扩展

适用于 **iOS 27.2.1 及以上版本**。在 iPhone Safari 中读取当前 YouTube 会话并转换为 Netscape 格式，可一键同步到自建 Yattee Server，也可以复制到服务器管理页手动导入。管理 API 与 Cookie 格式已按 [Yattee Server v1.0.11](https://github.com/yattee/yattee-server/releases/tag/v1.0.11) 核对。

## 用 GitHub Actions 生成 IPA

把本目录的内容提交到 GitHub 仓库根目录，保留隐藏目录 `.github`。将工作流提交到仓库默认分支，然后打开 **Actions → Build iOS IPA → Run workflow**。

| 模式 | 产物 | 使用条件 |
| --- | --- | --- |
| `unsigned` | `yattee-cookie-export-unsigned.ipa` | 无需 Apple 签名材料。用于验证构建，安装前需要重新签名。 |
| `ad-hoc` | `yattee-cookie-export-ad-hoc.ipa` | 使用 Apple Distribution 证书和两份 Ad Hoc 描述文件，可安装到两份描述文件均包含的 iPhone。 |

工作流使用 Xcode 27.2，并在打包后检查宿主 App 和扩展的 `MinimumOSVersion` 均为 `27.2.1`。运行完成后，从 Actions 运行详情页的 **Artifacts** 下载 ZIP，解压得到 IPA。

### Ad Hoc 签名设置

先在 Apple Developer 注册 iPhone 的 UDID，并创建两个显式 App ID。为宿主 App 和 Safari 扩展分别生成一份 iOS Ad Hoc 描述文件。两份文件都选中同一张 Apple Distribution 证书，并都包含要安装的 iPhone。证书连同私钥导出为带密码的 `.p12`。

在 GitHub 仓库进入 **Settings → Secrets and variables → Actions**，添加以下 Variables 和 Secrets。

| 类型 | 名称 | 值 |
| --- | --- | --- |
| Variable | `IOS_TEAM_ID` | Apple Developer Team ID |
| Variable | `IOS_APP_BUNDLE_ID` | 宿主 App 的 Bundle ID，例如 `com.yourname.yatteecookieexport` |
| Variable | `IOS_EXTENSION_BUNDLE_ID` | Safari 扩展的 Bundle ID。省略时用宿主 Bundle ID 加 `.Extension`，填写时以宿主 Bundle ID 加点开头。 |
| Secret | `IOS_CERTIFICATE_P12_BASE64` | Apple Distribution 证书和私钥的 `.p12`，Base64 编码 |
| Secret | `IOS_CERTIFICATE_PASSWORD` | `.p12` 导出密码 |
| Secret | `IOS_APP_PROFILE_BASE64` | 宿主 App 描述文件的 Base64 内容 |
| Secret | `IOS_EXTENSION_PROFILE_BASE64` | Safari 扩展描述文件的 Base64 内容 |

在 Linux 或 macOS 上，可以用 `base64 < 文件名 | tr -d '\n'` 生成相应 Secret 的值。证书和描述文件只放入 Secrets。通过支持安装 IPA 的设备管理工具将签名产物装到已注册的 iPhone，然后在 iPhone 的 Safari 扩展设置里启用。

## 使用 Xcode 本地安装到 iPhone

需要 iOS 27.2.1 或更新版本的 iPhone，以及装有 Xcode 27.2 或兼容新版 Xcode 的 Mac。

1. 解压源码，在终端进入含有本文件的目录。
2. 将扩展打包成 iOS Xcode 项目。

   ```sh
   xcrun safari-web-extension-packager ./extension --ios-only --swift --project-location ./ios-project --app-name "Yattee Cookie Export"
   bash scripts/install-native-handler.sh ./ios-project
   ```

3. 在生成的 Xcode 项目中，分别选中 iOS App 和 Safari 扩展两个 Target，在 **Build Settings → iOS Deployment Target** 将所有配置设为 `27.2.1`。给两个 Target 选择同一个签名团队，必要时修改 Bundle Identifier。连接并选择 iPhone，运行 iOS App。若手机提示开启「开发者模式」，按系统提示启用。
4. 在 iPhone 的「设置 → App → Safari → 扩展」中启用扩展。打开 YouTube 后，从 Safari 页面菜单调用该扩展，并允许它访问 YouTube。如果从无痕标签页使用，还需在同一扩展设置中允许无痕浏览。

## 一键同步到 Yattee Server

1. 在 Yattee Server 管理页的 **Sites** 中确认只有一个已启用、提取器为 `youtube` 的站点。
2. 在 Safari 登录 YouTube，并打开扩展。在「Yattee Server 设置」中输入你自己服务器的 HTTPS 根地址，例如 `https://yattee.example.com`。如果反向代理用了路径前缀，可以填写 `https://example.com/yattee`。地址末尾省略 `/admin` 和 `/api`。输入 Yattee 管理员用户名和密码，点「测试连接并保存」。在 Safari 提示中允许该服务器的网站访问权限。管理 API 通过认证且找到唯一启用的 YouTube 站点后，扩展将该 HTTPS 地址和账号密码存入此 iPhone 的钥匙串。
3. 之后可直接点「读取并同步到服务器」。操作期间保持弹窗打开。扩展会用 HTTP Basic Auth 调用管理 API，完成后提示服务器是否验证了会话。
4. 在 Yattee 管理页查看新凭据，或用 **Test** 验证播放。服务器暂时无法验证时，扩展会报告已上传，已有条目会继续保留。

「测试连接」检查 HTTPS 连接、管理员认证，以及是否存在唯一启用的 YouTube 站点。测试过程不读取或上传 YouTube Cookie。同步前也会完成同样的检查。要更换密码，在设置中重新输入并测试保存。也可以点「忘记已保存的账号」。从 1.1.0 升级时，旧版保存的服务器地址会自动填入，首次仍需验证账号。同步把会话凭据发给弹窗所显示的 HTTPS 服务器，并拒绝重定向。服务器接受并验证新凭据后，扩展才会清理以前由扩展创建的较旧条目。手工添加的条目可以在管理页自行处理。

## 手动更新 Yattee Server 凭据

1. 在 iPhone 的 Safari 登录 YouTube，保留该标签页。
2. 从当前标签页打开扩展，点「读取当前 YouTube 会话」，再点「复制 cookies.txt」。按钮复制的是完整的 Cookie 文件文本。
3. 使用 HTTPS 打开你自己的 Yattee Server 管理页。在「Sites → YouTube」中，添加或更新类型为 `cookies_file` 的凭据，粘贴完整文本并保存。
4. 运行站点的 **Test**。管理页如果提供 **Validate**，可用它检查 YouTube 会话是否仍有效。更新过期凭据时，确认新的凭据可用后再移除旧条目。
5. 粘贴后可复制一段普通文字来覆盖剪贴板。Cookie 具有会话凭据的敏感性，请仅将其粘贴到你控制的服务器。

Yattee v1.0.11 的登录探测需要非空的 `LOGIN_INFO`，以及 `SAPISID`、`__Secure-1PAPISID`、`__Secure-3PAPISID` 三者之一。其解析器会把所有以 `#` 开头的行当作注释，因此用于上传和手动粘贴的文本把 HttpOnly Cookie 写为普通七列记录，文件中不保留 HttpOnly 标记。扩展只检查字段是否齐全，会话是否有效以服务器探测结果为准。

如果服务器显示已退出登录或凭据过期，请重新导出。yt-dlp 建议在独立的无痕会话登录，然后在同一标签页打开 [youtube.com/robots.txt](https://www.youtube.com/robots.txt)，导出后关闭该无痕标签页，以减少 Cookie 随浏览会话轮换的情况。

## 验证范围

### USB 真机日志

在这台 Linux 电脑上用 USB 连接 iPhone，解锁并在手机上信任此电脑。运行 `idevice_id -l` 确认设备可见，再运行 `idevicesyslog --no-colors -m YatteeCookieExport`。保持命令运行，在 Safari 打开扩展并重现问题。连接多部设备时可以用 `-u UDID` 选择目标。

扩展将读取结果、同步阶段、HTTP 方法和状态码、钥匙串操作和 OSStatus 写入系统日志。HTTP 状态为 0 表示未收到响应。钥匙串返回 0 表示成功，首次载入时 -25300 表示还没有保存账号。日志字段仅接受预定义事件名和数值。

### 构建与接口验证

在项目根目录运行 `node --test tests/*.mjs`（Node.js 22.7 或更新版本）可检查 Cookie 格式、登录字段和站点匹配。另已在 Linux 上用合成 Cookie 对本地 Yattee Server v1.0.11 的 HTTPS 管理 API 做过联调，覆盖管理员认证、上传成功、拒收、验证结果不确定以及旧凭据清理。联调模拟了 YouTube 对登录探测的响应。Xcode 27.2 已在 GitHub Actions 成功构建未签名 IPA，下载后的 App 和扩展均声明最低版本为 27.2.1。iPhone 上的 Safari、钥匙串通信和真实 YouTube 会话仍待实测。[首次成功构建](https://github.com/FengIsGod/yattee-safari-cookie-export/actions/runs/48706405813)

## 参考

- [Apple 的 Safari 扩展打包说明](https://developer.apple.com/documentation/safariservices/packaging-a-web-extension-for-safari)
- [WebExtensions 的 cookies.getAll() 兼容性](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/cookies/getAll)
- [Yattee Server v1.0.11 管理 API](https://github.com/yattee/yattee-server/blob/v1.0.11/routers/admin/sites.py)
- [Yattee Server 的凭据配置](https://docs.yattee.stream/docs/server/admin/credentials)
- [yt-dlp 的 YouTube Cookie 导出说明](https://github.com/yt-dlp/yt-dlp/wiki/Extractors#exporting-youtube-cookies)
