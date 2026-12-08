using System;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.IO;
using System.Net;
using System.Reflection;
using System.Text.RegularExpressions;
using System.Threading;
using System.Windows.Forms;

[assembly: AssemblyTitle("OceanScope One-Click Launcher")]
[assembly: AssemblyDescription("One-click Windows desktop control launcher with live health checks for OceanScope Maritime Intelligence")]
[assembly: AssemblyCompany("OceanScope")]
[assembly: AssemblyProduct("OceanScope")]
[assembly: AssemblyVersion("1.0.0.0")]
[assembly: AssemblyFileVersion("1.0.0.0")]

namespace OceanScopeLauncherApp
{
    internal static class Program
    {
        [STAThread]
        private static int Main(string[] args)
        {
            string exeDir = AppDomain.CurrentDomain.BaseDirectory;
            string repoRoot = LocateRepoRoot(exeDir);

            if (args != null && args.Length > 0)
            {
                for (int i = 0; i < args.Length; i++)
                {
                    if (string.Equals(args[i], "--check", StringComparison.OrdinalIgnoreCase))
                    {
                        bool hasHelper = !string.IsNullOrEmpty(repoRoot) &&
                            File.Exists(Path.Combine(repoRoot, "scripts", "launcher", "run-oneclick.ps1"));
                        bool hasApiVenv = !string.IsNullOrEmpty(repoRoot) &&
                            File.Exists(Path.Combine(repoRoot, "apps", "api", ".venv", "Scripts", "uvicorn.exe"));
                        Console.WriteLine("RepoRoot=" + (repoRoot ?? "<not found>"));
                        Console.WriteLine("OneClickHelper=" + (hasHelper ? "OK" : "MISSING"));
                        Console.WriteLine("ApiVenv=" + (hasApiVenv ? "OK" : "MISSING"));
                        Console.WriteLine("DockerInPath=" + (CommandExists("docker.exe") ? "YES" : "NO"));
                        Console.WriteLine("NodeInPath=" + (CommandExists("node.exe") ? "YES" : "NO"));
                        return hasHelper ? 0 : 2;
                    }
                }
            }

            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.Run(new LauncherForm(repoRoot));
            return 0;
        }

        internal static string LocateRepoRoot(string startDir)
        {
            if (string.IsNullOrEmpty(startDir)) return null;
            string direct = Path.Combine(startDir, "oceanscope-maritime-intelligence");
            if (IsOceanScopeRoot(direct)) return Path.GetFullPath(direct);

            DirectoryInfo cur = new DirectoryInfo(startDir);
            for (int depth = 0; depth < 6 && cur != null; depth++)
            {
                if (IsOceanScopeRoot(cur.FullName)) return cur.FullName;
                cur = cur.Parent;
            }
            return null;
        }

        private static bool IsOceanScopeRoot(string dir)
        {
            if (string.IsNullOrEmpty(dir) || !Directory.Exists(dir)) return false;
            return File.Exists(Path.Combine(dir, "package.json")) &&
                   File.Exists(Path.Combine(dir, "scripts", "launcher", "run-oneclick.ps1"));
        }

        internal static bool CommandExists(string exeName)
        {
            string pathEnv = Environment.GetEnvironmentVariable("PATH") ?? string.Empty;
            string[] dirs = pathEnv.Split(';');
            for (int i = 0; i < dirs.Length; i++)
            {
                string d = dirs[i].Trim().Trim('"');
                if (string.IsNullOrEmpty(d)) continue;
                try
                {
                    if (File.Exists(Path.Combine(d, exeName))) return true;
                }
                catch { }
            }
            return false;
        }

        internal static string FetchHttpBody(string url, int timeoutMs, out bool ok)
        {
            ok = false;
            try
            {
                HttpWebRequest req = (HttpWebRequest)WebRequest.Create(url);
                req.Method = "GET";
                req.Timeout = timeoutMs;
                req.ReadWriteTimeout = timeoutMs;
                using (HttpWebResponse resp = (HttpWebResponse)req.GetResponse())
                {
                    int code = (int)resp.StatusCode;
                    ok = (code >= 200 && code < 400);
                    using (Stream stream = resp.GetResponseStream())
                    {
                        if (stream == null) return string.Empty;
                        using (StreamReader reader = new StreamReader(stream))
                        {
                            return reader.ReadToEnd();
                        }
                    }
                }
            }
            catch
            {
                return string.Empty;
            }
        }

        internal static bool CheckDockerDaemon()
        {
            try
            {
                ProcessStartInfo psi = new ProcessStartInfo();
                psi.FileName = "docker";
                psi.Arguments = "info --format {{.ServerVersion}}";
                psi.CreateNoWindow = true;
                psi.UseShellExecute = false;
                psi.RedirectStandardOutput = true;
                psi.RedirectStandardError = true;
                using (Process p = Process.Start(psi))
                {
                    if (p == null) return false;
                    // Drain both streams asynchronously to avoid pipe-buffer deadlocks.
                    p.BeginOutputReadLine();
                    p.BeginErrorReadLine();
                    if (!p.WaitForExit(3000))
                    {
                        try { p.Kill(); } catch { }
                        return false;
                    }
                    return p.ExitCode == 0;
                }
            }
            catch
            {
                return false;
            }
        }
    }

    internal sealed class LauncherForm : Form
    {
        private readonly string _repoRoot;

        // Obsidian Maritime Instrument Palette (matches OceanScope Web UI)
        private readonly Color _bg = Color.FromArgb(11, 15, 23);
        private readonly Color _card = Color.FromArgb(18, 24, 36);
        private readonly Color _tileOff = Color.FromArgb(26, 33, 48);
        private readonly Color _border = Color.FromArgb(46, 58, 79);
        private readonly Color _text = Color.FromArgb(241, 245, 249);
        private readonly Color _muted = Color.FromArgb(148, 163, 184);
        private readonly Color _gold = Color.FromArgb(245, 158, 11);
        private readonly Color _emerald = Color.FromArgb(16, 185, 129);
        private readonly Color _teal = Color.FromArgb(20, 184, 166);
        private readonly Color _sky = Color.FromArgb(56, 189, 248);
        private readonly Color _coral = Color.FromArgb(244, 63, 94);

        private Label _lblOverall;
        private Label _lblDocker;
        private Label _lblApi;
        private Label _lblUi;
        private Label _lblDbRedis;
        private Label _lblSources;
        private Label _lblWeather;
        private Label _lblPrereq;
        private Label _lblToast;
        private System.Windows.Forms.Timer _pollTimer;
        private int _refreshRunning;

        public LauncherForm(string repoRoot)
        {
            _repoRoot = repoRoot;

            Text = "OceanScope 一键启动控制台  ·  全球港航态势感知平台";
            ClientSize = new Size(700, 560);
            FormBorderStyle = FormBorderStyle.FixedSingle;
            MaximizeBox = false;
            StartPosition = FormStartPosition.CenterScreen;
            BackColor = _bg;
            ForeColor = _text;
            Font = new Font("Microsoft YaHei UI", 9.0f, FontStyle.Regular);

            try
            {
                Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            }
            catch { }

            BuildUi();

            _pollTimer = new System.Windows.Forms.Timer();
            _pollTimer.Interval = 15000;
            _pollTimer.Tick += delegate { RefreshStatusAsync(); };
            Shown += delegate
            {
                if (_repoRoot == null)
                {
                    MessageBox.Show(
                        "Could not locate the OceanScope repository root (package.json + scripts\\launcher\\run-oneclick.ps1).\n\n" +
                        "Please keep OceanScope_Launcher.exe inside the project folder.",
                        "OceanScope Launcher",
                        MessageBoxButtons.OK,
                        MessageBoxIcon.Warning);
                }
                RefreshStatusAsync();
                _pollTimer.Start();
            };
            FormClosing += delegate
            {
                if (_pollTimer != null) _pollTimer.Stop();
            };
        }

        private void BuildUi()
        {
            // Header Banner with Obsidian + Brass-Gold Maritime Accent Line
            Panel header = new Panel();
            header.Dock = DockStyle.Top;
            header.Height = 88;
            header.Paint += delegate(object s, PaintEventArgs e)
            {
                using (LinearGradientBrush br = new LinearGradientBrush(
                    header.ClientRectangle,
                    Color.FromArgb(14, 21, 35),
                    Color.FromArgb(22, 33, 52),
                    12f))
                {
                    e.Graphics.FillRectangle(br, header.ClientRectangle);
                }
                using (SolidBrush goldBar = new SolidBrush(_gold))
                {
                    e.Graphics.FillRectangle(goldBar, 0, header.Height - 2, header.Width, 2);
                }
            };
            Controls.Add(header);

            Label lblKicker = new Label();
            lblKicker.Text = "OCEANSCOPE 全球海事智能平台  ·  真实官方数据源";
            lblKicker.ForeColor = Color.FromArgb(251, 191, 36);
            lblKicker.BackColor = Color.Transparent;
            lblKicker.Font = new Font("Microsoft YaHei UI", 8.0f, FontStyle.Bold);
            lblKicker.Location = new Point(22, 12);
            lblKicker.AutoSize = true;
            header.Controls.Add(lblKicker);

            Label lblTitle = new Label();
            lblTitle.Text = "OceanScope  —  一键启动与健康控制台";
            lblTitle.ForeColor = Color.White;
            lblTitle.BackColor = Color.Transparent;
            lblTitle.Font = new Font("Microsoft YaHei UI", 14.5f, FontStyle.Bold);
            lblTitle.Location = new Point(20, 30);
            lblTitle.AutoSize = true;
            header.Controls.Add(lblTitle);

            Label lblSub = new Label();
            lblSub.UseMnemonic = false;
            lblSub.Text = "一键拉起 PostGIS、Redis、后端接口 (:8010)、3D 地球界面 (:5173) 并同步 USGS 与 Open-Meteo 实时源";
            lblSub.ForeColor = Color.FromArgb(203, 213, 225);
            lblSub.BackColor = Color.Transparent;
            lblSub.Font = new Font("Microsoft YaHei UI", 8.2f, FontStyle.Regular);
            lblSub.Location = new Point(22, 60);
            lblSub.AutoSize = true;
            header.Controls.Add(lblSub);

            _lblOverall = new Label();
            _lblOverall.Text = "检测中...";
            _lblOverall.TextAlign = ContentAlignment.MiddleCenter;
            _lblOverall.BackColor = Color.FromArgb(30, 41, 59);
            _lblOverall.ForeColor = Color.FromArgb(226, 232, 240);
            _lblOverall.Font = new Font("Microsoft YaHei UI", 8.5f, FontStyle.Bold);
            _lblOverall.Location = new Point(526, 24);
            _lblOverall.Size = new Size(152, 30);
            header.Controls.Add(_lblOverall);

            // Card 1: Live 6-Tile Health Dashboard
            Panel statusCard = CreateCard(18, 102, 664, 136);
            Controls.Add(statusCard);

            Label lblStTitle = new Label();
            lblStTitle.Text = "系统与官方数据源实时健康巡检（每 15 秒自动刷新）";
            lblStTitle.Font = new Font("Microsoft YaHei UI", 8.2f, FontStyle.Bold);
            lblStTitle.ForeColor = _muted;
            lblStTitle.Location = new Point(14, 10);
            lblStTitle.AutoSize = true;
            statusCard.Controls.Add(lblStTitle);

            Button btnRefresh = CreateSmallButton("立即刷新", 556, 6, 94, 24, _tileOff, _text);
            btnRefresh.Click += delegate { RefreshStatusAsync(); };
            statusCard.Controls.Add(btnRefresh);

            _lblDocker  = CreateHealthTile("Docker 引擎：检测中...", 14, 36, 204);
            _lblApi     = CreateHealthTile("后端接口 (:8010)：...", 228, 36, 204);
            _lblUi      = CreateHealthTile("3D 界面 (:5173)：...", 442, 36, 208);
            _lblDbRedis = CreateHealthTile("PostGIS & Redis：...", 14, 70, 204);
            _lblSources = CreateHealthTile("官方数据源：...", 228, 70, 204);
            _lblWeather = CreateHealthTile("全球海况风场：...", 442, 70, 208);
            statusCard.Controls.Add(_lblDocker);
            statusCard.Controls.Add(_lblApi);
            statusCard.Controls.Add(_lblUi);
            statusCard.Controls.Add(_lblDbRedis);
            statusCard.Controls.Add(_lblSources);
            statusCard.Controls.Add(_lblWeather);

            _lblPrereq = new Label();
            _lblPrereq.UseMnemonic = false;
            _lblPrereq.Text = _repoRoot != null
                ? "正在检测 Docker、Python 虚拟环境与 Node.js..."
                : "未找到项目根目录。";
            _lblPrereq.ForeColor = _muted;
            _lblPrereq.Font = new Font("Microsoft YaHei UI", 8.0f, FontStyle.Regular);
            _lblPrereq.Location = new Point(14, 108);
            _lblPrereq.Size = new Size(636, 18);
            _lblPrereq.AutoEllipsis = true;
            statusCard.Controls.Add(_lblPrereq);

            // Card 2: One-Click Controls
            Panel ctrlCard = CreateCard(18, 250, 664, 118);
            Controls.Add(ctrlCard);

            Button btnStart = CreateActionButton("▶  一键启动 OceanScope（全栈服务 + 官源同步）", 14, 14, 396, 46, _emerald, Color.FromArgb(6, 20, 14), 10.0f);
            btnStart.Enabled = (_repoRoot != null);
            btnStart.Click += delegate { RunAction("Start"); };
            ctrlCard.Controls.Add(btnStart);

            Button btnSync = CreateActionButton("↻  同步 USGS 地震与海况", 418, 14, 232, 46, _teal, Color.FromArgb(6, 20, 20), 9.4f);
            btnSync.Enabled = (_repoRoot != null);
            btnSync.Click += delegate { RunAction("SyncFeeds"); };
            ctrlCard.Controls.Add(btnSync);

            Button btnStop = CreateActionButton("■ 安全停止（保留数据）", 14, 70, 204, 34, Color.FromArgb(76, 17, 29), Color.FromArgb(254, 205, 211), 8.8f);
            btnStop.FlatAppearance.BorderColor = _coral;
            btnStop.FlatAppearance.BorderSize = 1;
            btnStop.Enabled = (_repoRoot != null);
            btnStop.Click += delegate { RunAction("Stop"); };
            ctrlCard.Controls.Add(btnStop);

            Button btnStatus = CreateActionButton("完整健康状态报告", 226, 70, 204, 34, _tileOff, _text, 8.8f);
            btnStatus.FlatAppearance.BorderColor = _border;
            btnStatus.FlatAppearance.BorderSize = 1;
            btnStatus.Enabled = (_repoRoot != null);
            btnStatus.Click += delegate { RunAction("Status"); };
            ctrlCard.Controls.Add(btnStatus);

            Button btnLogs = CreateActionButton("查看运行日志", 438, 70, 212, 34, Color.FromArgb(51, 35, 14), Color.FromArgb(253, 230, 138), 8.8f);
            btnLogs.FlatAppearance.BorderColor = _gold;
            btnLogs.FlatAppearance.BorderSize = 1;
            btnLogs.Enabled = (_repoRoot != null);
            btnLogs.Click += delegate { RunAction("Logs"); };
            ctrlCard.Controls.Add(btnLogs);

            // Card 3: Quick-Open Links
            Panel linkCard = CreateCard(18, 380, 664, 58);
            Controls.Add(linkCard);

            Button btnOpenUi = CreateSmallButton("打开 3D 指挥中心 (:5173)", 14, 12, 214, 34, Color.FromArgb(20, 56, 86), Color.FromArgb(186, 230, 253));
            btnOpenUi.Click += delegate { OpenTarget("http://localhost:5173/"); };
            linkCard.Controls.Add(btnOpenUi);

            Button btnOpenApi = CreateSmallButton("接口文档 (:8010/docs)", 236, 12, 150, 34, Color.FromArgb(14, 58, 52), Color.FromArgb(153, 246, 228));
            btnOpenApi.Click += delegate { OpenTarget("http://127.0.0.1:8010/docs"); };
            linkCard.Controls.Add(btnOpenApi);

            Button btnStatusJson = CreateSmallButton("实时状态 JSON", 394, 12, 126, 34, _tileOff, _text);
            btnStatusJson.Click += delegate { OpenTarget("http://127.0.0.1:8010/system/status"); };
            linkCard.Controls.Add(btnStatusJson);

            Button btnFolder = CreateSmallButton("打开项目目录", 528, 12, 122, 34, _tileOff, _text);
            btnFolder.Enabled = (_repoRoot != null);
            btnFolder.Click += delegate { if (_repoRoot != null) OpenTarget(_repoRoot); };
            linkCard.Controls.Add(btnFolder);

            // Card 4: Real Data Provenance Summary
            Panel infoCard = CreateCard(18, 450, 664, 74);
            Controls.Add(infoCard);

            Label lblInfoTitle = new Label();
            lblInfoTitle.Text = "真实官方与开放数据覆盖清单（零伪造生产数据）";
            lblInfoTitle.Font = new Font("Microsoft YaHei UI", 8.0f, FontStyle.Bold);
            lblInfoTitle.ForeColor = Color.FromArgb(251, 191, 36);
            lblInfoTitle.Location = new Point(14, 10);
            lblInfoTitle.AutoSize = true;
            infoCard.Controls.Add(lblInfoTitle);

            Label lblInfoBody = new Label();
            lblInfoBody.UseMnemonic = false;
            lblInfoBody.Text =
                "• 港口：UNECE UN/LOCODE (17,600 公开港口)   • 实时船舶：Pelyr + Fintraffic 官方免密钥 AIS & 靠港\n" +
                "• 灾情/地震：USGS 24h + 联合国 GDACS 台风   • 气象洋流：Open-Meteo 162 全球网格   • 独立航班：adsb.lol + adsbdb";
            lblInfoBody.ForeColor = Color.FromArgb(203, 213, 225);
            lblInfoBody.Font = new Font("Microsoft YaHei UI", 7.8f, FontStyle.Regular);
            lblInfoBody.Location = new Point(14, 30);
            lblInfoBody.Size = new Size(638, 36);
            infoCard.Controls.Add(lblInfoBody);

            // Bottom Toast Status Line
            _lblToast = new Label();
            _lblToast.UseMnemonic = false;
            _lblToast.Text = "就绪。点击“一键启动 OceanScope”即可启动全部容器、前后端服务并自动打开 3D 指挥中心。";
            _lblToast.ForeColor = _muted;
            _lblToast.Font = new Font("Microsoft YaHei UI", 8.0f, FontStyle.Regular);
            _lblToast.Location = new Point(20, 534);
            _lblToast.Size = new Size(660, 18);
            Controls.Add(_lblToast);
        }

        private Panel CreateCard(int x, int y, int w, int h)
        {
            Panel p = new Panel();
            p.Location = new Point(x, y);
            p.Size = new Size(w, h);
            p.BackColor = _card;
            p.Paint += delegate(object s, PaintEventArgs e)
            {
                using (Pen pen = new Pen(_border, 1f))
                {
                    e.Graphics.DrawRectangle(pen, 0, 0, p.Width - 1, p.Height - 1);
                }
            };
            return p;
        }

        private Label CreateHealthTile(string text, int x, int y, int w)
        {
            Label l = new Label();
            l.UseMnemonic = false;
            l.Text = text;
            l.Location = new Point(x, y);
            l.Size = new Size(w, 26);
            l.TextAlign = ContentAlignment.MiddleCenter;
            l.BackColor = _tileOff;
            l.ForeColor = _muted;
            l.Font = new Font("Segoe UI", 8.2f, FontStyle.Bold);
            return l;
        }

        private Button CreateActionButton(string text, int x, int y, int w, int h, Color bg, Color fg, float fontSize)
        {
            Button b = new Button();
            b.UseMnemonic = false;
            b.Text = text;
            b.Location = new Point(x, y);
            b.Size = new Size(w, h);
            b.BackColor = bg;
            b.ForeColor = fg;
            b.FlatStyle = FlatStyle.Flat;
            b.FlatAppearance.BorderSize = 0;
            b.Font = new Font("Segoe UI", fontSize, FontStyle.Bold);
            b.Cursor = Cursors.Hand;
            return b;
        }

        private Button CreateSmallButton(string text, int x, int y, int w, int h, Color bg, Color fg)
        {
            Button b = new Button();
            b.UseMnemonic = false;
            b.Text = text;
            b.Location = new Point(x, y);
            b.Size = new Size(w, h);
            b.BackColor = bg;
            b.ForeColor = fg;
            b.FlatStyle = FlatStyle.Flat;
            b.FlatAppearance.BorderColor = _border;
            b.FlatAppearance.BorderSize = 1;
            b.Font = new Font("Segoe UI", 8.2f, FontStyle.Bold);
            b.Cursor = Cursors.Hand;
            return b;
        }

        private void OpenTarget(string target)
        {
            try
            {
                Process.Start(new ProcessStartInfo(target) { UseShellExecute = true });
                _lblToast.ForeColor = _sky;
                _lblToast.Text = "Opened: " + target;
            }
            catch (Exception ex)
            {
                MessageBox.Show("Could not open " + target + "\n\n" + ex.Message, "OceanScope Launcher",
                    MessageBoxButtons.OK, MessageBoxIcon.Warning);
            }
        }

        private void RunAction(string action)
        {
            if (string.IsNullOrEmpty(_repoRoot)) return;
            string scriptPath = Path.Combine(_repoRoot, "scripts", "launcher", "run-oneclick.ps1").Replace("\"", "");
            string args = string.Format("-NoProfile -ExecutionPolicy Bypass -File \"{0}\" -Action {1}", scriptPath, action);
            try
            {
                ProcessStartInfo psi = new ProcessStartInfo();
                psi.FileName = "powershell.exe";
                psi.Arguments = args;
                psi.WorkingDirectory = _repoRoot;
                psi.UseShellExecute = true;
                Process p = Process.Start(psi);
                _lblToast.ForeColor = _sky;
                _lblToast.Text = "Running [" + action + "] in progress console — live health lights update automatically...";
                if (p != null)
                {
                    ThreadPool.QueueUserWorkItem(delegate
                    {
                        try
                        {
                            p.WaitForExit();
                            if (!IsDisposed && IsHandleCreated)
                            {
                                BeginInvoke((MethodInvoker)delegate { RefreshStatusAsync(); });
                            }
                        }
                        catch { }
                    });
                }
            }
            catch (Exception ex)
            {
                MessageBox.Show("Failed to launch PowerShell:\n" + ex.Message, "OceanScope Launcher",
                    MessageBoxButtons.OK, MessageBoxIcon.Error);
            }
        }

        private void RefreshStatusAsync()
        {
            if (Interlocked.Exchange(ref _refreshRunning, 1) == 1) return;
            ThreadPool.QueueUserWorkItem(delegate
            {
                try
                {
                    bool hasDocker = Program.CommandExists("docker.exe");
                    bool dockerUp = hasDocker && Program.CheckDockerDaemon();
                    bool hasNode = Program.CommandExists("node.exe");
                    bool hasVenv = !string.IsNullOrEmpty(_repoRoot) &&
                        File.Exists(Path.Combine(_repoRoot, "apps", "api", ".venv", "Scripts", "uvicorn.exe"));

                    bool apiOk;
                    string statusBody = Program.FetchHttpBody("http://127.0.0.1:8010/system/status", 1500, out apiOk);
                    bool dbOk = apiOk && statusBody.IndexOf("\"database\":{\"state\":\"LIVE\"", StringComparison.OrdinalIgnoreCase) >= 0;
                    bool redisOk = apiOk && statusBody.IndexOf("\"redis\":{\"state\":\"LIVE\"", StringComparison.OrdinalIgnoreCase) >= 0;

                    bool sourcesOk;
                    string sourcesBody = Program.FetchHttpBody("http://127.0.0.1:8010/data/sources", 1500, out sourcesOk);
                    int usableSources = sourcesOk ? Regex.Matches(sourcesBody, "\"has_usable_data\":true").Count : 0;
                    int totalSources = sourcesOk ? Regex.Matches(sourcesBody, "\"has_usable_data\":").Count : 0;

                    bool uiOk;
                    Program.FetchHttpBody("http://127.0.0.1:5173/", 1200, out uiOk);

                    bool wxOk;
                    Program.FetchHttpBody("http://127.0.0.1:8010/health/ready", 1500, out wxOk);

                    int healthyCount = (dockerUp ? 1 : 0) + (apiOk ? 1 : 0) + (uiOk ? 1 : 0) +
                                       ((dbOk && redisOk) ? 1 : 0) + (usableSources > 0 ? 1 : 0) + (wxOk ? 1 : 0);

                    if (IsDisposed || !IsHandleCreated) return;
                    BeginInvoke((MethodInvoker)delegate
                    {
                        Color okBg = Color.FromArgb(6, 78, 59);
                        Color okFg = Color.FromArgb(167, 243, 208);
                        Color warnBg = Color.FromArgb(78, 52, 16);
                        Color warnFg = Color.FromArgb(253, 230, 138);

                        SetTile(_lblDocker,
                            dockerUp ? "● Docker：运行中" : (hasDocker ? "○ Docker：已停止" : "○ Docker：未安装"),
                            dockerUp ? okBg : warnBg, dockerUp ? okFg : warnFg);

                        SetTile(_lblApi,
                            apiOk ? "● 后端 (:8010)：运行中" : "○ 后端 (:8010)：已停止",
                            apiOk ? okBg : _tileOff, apiOk ? okFg : _muted);

                        SetTile(_lblUi,
                            uiOk ? "● 3D 界面 (:5173)：运行中" : "○ 3D 界面 (:5173)：已停止",
                            uiOk ? okBg : _tileOff, uiOk ? okFg : _muted);

                        SetTile(_lblDbRedis,
                            (dbOk && redisOk) ? "● PostGIS & Redis：正常" : (apiOk ? "◐ 数据库/缓存：降级" : "○ 数据库与缓存：已停止"),
                            (dbOk && redisOk) ? okBg : (apiOk ? warnBg : _tileOff),
                            (dbOk && redisOk) ? okFg : (apiOk ? warnFg : _muted));

                        SetTile(_lblSources,
                            totalSources > 0 ? string.Format("● 官方源可用：{0}/{1}", usableSources, totalSources) : "○ 官方源：未启动",
                            (usableSources > 0 && usableSources == totalSources) ? okBg : (usableSources > 0 ? warnBg : _tileOff),
                            (usableSources > 0 && usableSources == totalSources) ? okFg : (usableSources > 0 ? warnFg : _muted));

                        SetTile(_lblWeather,
                            wxOk ? "● 全球风场：MODEL DATA" : "○ 全球风场：未启动",
                            wxOk ? okBg : _tileOff, wxOk ? okFg : _muted);

                        if (healthyCount == 6)
                        {
                            SetTile(_lblOverall, "● 6/6 全部正常", okBg, okFg);
                        }
                        else if (healthyCount > 0)
                        {
                            SetTile(_lblOverall, string.Format("◐ {0}/6 运行中", healthyCount), warnBg, warnFg);
                        }
                        else
                        {
                            SetTile(_lblOverall, "○ 已停止", _tileOff, _muted);
                        }

                        if (_repoRoot != null)
                        {
                            _lblPrereq.Text = string.Format(
                                "环境检测：Docker {0}  |  Python 虚拟环境 {1}  |  Node {2}  |  目录：{3}",
                                hasDocker ? "正常" : "缺失",
                                hasVenv ? "正常" : "缺失",
                                hasNode ? "正常" : "缺失",
                                _repoRoot);
                        }
                    });
                }
                catch { }
                finally
                {
                    Interlocked.Exchange(ref _refreshRunning, 0);
                }
            });
        }

        private static void SetTile(Label lbl, string text, Color bg, Color fg)
        {
            lbl.Text = text;
            lbl.BackColor = bg;
            lbl.ForeColor = fg;
        }
    }
}
