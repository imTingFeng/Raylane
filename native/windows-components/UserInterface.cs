using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Reflection;
using System.Windows.Forms;

namespace Raylane.Components
{
    internal static class UI
    {
        private static readonly Dictionary<string,string> Translations = Load();
        private static Dictionary<string,string> Load()
        {
            using (var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("strings.json"))
            {
                if (stream == null) return new Dictionary<string,string>();
                using (var reader = new StreamReader(stream))
                {
                    var languages = Files.Decode<Dictionary<string, Dictionary<string,string>>>(reader.ReadToEnd());
                    var culture = CultureInfo.CurrentUICulture;
                    while (culture.Name != "")
                    {
                        if (languages.TryGetValue(culture.Name, out var entries)) return entries;
                        culture = culture.Parent;
                    }
                }
            }
            return new Dictionary<string,string>();
        }

        public static string T(string text) => Translations.TryGetValue(text, out var translated) ? translated : text;
        public static void Show(string text, MessageBoxIcon icon = MessageBoxIcon.Information)
        {
#if COMPONENT_TEST
            TestShell.Message(text);
#else
            MessageBox.Show(T(text), Installation.DisplayName, MessageBoxButtons.OK, icon);
#endif
        }

        public static void Reply(object value)
        {
            if (!Console.IsOutputRedirected) throw new InvalidOperationException("A private response channel is required.");
            using (var writer = new StreamWriter(Console.OpenStandardOutput(), Files.Utf8)) writer.Write(Files.Json(value));
        }

        public static void SignIn(Installation app, bool client, bool enabled)
        {
            if (client ? app.client == null : app.server == null) throw new InvalidOperationException("Component not installed.");
            var previous = client ? app.signInClient : app.signInServer;
            if (client) app.signInClient = enabled;
            else app.signInServer = enabled;
            try
            {
                Registration.SetStartup(app, client, enabled);
                Files.Write(Path.Combine(app.Root, Installation.Record), Files.Json(app));
            }
            catch
            {
                if (client) app.signInClient = previous;
                else app.signInServer = previous;
                Registration.SetStartup(app, client, previous);
                throw;
            }
        }
    }
}
