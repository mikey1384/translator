import { useTranslation } from 'react-i18next';
import { useEffect, useState } from 'react';
import CreditCard from '../../components/CreditCard';
import AdminResetButton from '../../components/AdminResetButton';
import Button from '../../components/Button';
import { useAiStore } from '../../state';
import { SystemIPC } from '../../ipc';
import Section from '../../components/Section';
import {
  BOOKMARKLET_GUIDE_URL,
  BOOKMARKLET_HREF,
} from '../../utils/bookmarklet';
import { logButton } from '../../utils/logger';
import QualityToggles from './QualityToggles';
import DubbingVoiceSelector from './DubbingVoiceSelector';
import DubbingMixSlider from './DubbingMixSlider';
import ByoUnlockCard from './ByoUnlockCard';
import ApiKeyModeToggle from './ApiKeyModeToggle';
import ByoOpenAiSection from './ByoOpenAiSection';
import SiteConnectionSection from './SiteConnectionSection';
import PrivacySection from './PrivacySection';
import AgentControlSection from './AgentControlSection';
import CreditTransferSection from './CreditTransferSection';
import { hasAnyByoEntitlementUnlocked } from '../../state/byo-runtime';
import { settingsCenterColumnStyles, settingsPageLayoutStyles } from './styles';

export default function SettingsPage() {
  const { t } = useTranslation();
  const byoUnlocked = useAiStore(state => state.byoUnlocked);
  const byoAnthropicUnlocked = useAiStore(state => state.byoAnthropicUnlocked);
  const byoGeminiUnlocked = useAiStore(state => state.byoGeminiUnlocked);
  const byoElevenLabsUnlocked = useAiStore(
    state => state.byoElevenLabsUnlocked
  );
  const adminByoPreviewMode = useAiStore(state => state.adminByoPreviewMode);
  const useApiKeysMode = useAiStore(state => state.useApiKeysMode);
  const [isAdmin, setIsAdmin] = useState(false);
  const [bookmarkletCopied, setBookmarkletCopied] = useState(false);

  // Effective BYO unlocked state (respects admin preview mode)
  const effectiveByoUnlocked =
    hasAnyByoEntitlementUnlocked({
      byoUnlocked,
      byoAnthropicUnlocked,
      byoGeminiUnlocked,
      byoElevenLabsUnlocked,
    }) && !adminByoPreviewMode;

  useEffect(() => {
    let mounted = true;
    const checkAdminStatus = async () => {
      try {
        const admin = await SystemIPC.isAdminMode();
        if (mounted) {
          setIsAdmin(admin);
        }
      } catch (error) {
        console.error('Failed to check admin status:', error);
        if (mounted) {
          setIsAdmin(false);
        }
      }
    };

    void checkAdminStatus();
    return () => {
      mounted = false;
    };
  }, []);

  // Show Stage5 credits section when:
  // - BYO is not unlocked (default flow)
  // - OR BYO is unlocked but API-key mode is OFF (using credits)
  const showStage5Section = !effectiveByoUnlocked || !useApiKeysMode;

  return (
    <div
      className={settingsPageLayoutStyles}
      data-translator-destination="settings"
    >
      {/* Ordered by what people come here to do: get minutes, translate
          free with their own AI, then tune quality. Everything else follows. */}
      {showStage5Section && <CreditCard />}

      <ApiKeyModeToggle />

      <AgentControlSection />

      {showStage5Section && (
        <Section
          destination="settings-quality"
          title={t(
            'settings.performanceQuality.title',
            'Performance & quality'
          )}
          className={settingsCenterColumnStyles}
        >
          <QualityToggles />
          <DubbingVoiceSelector />
          <DubbingMixSlider />
        </Section>
      )}

      <CreditTransferSection />

      <ByoUnlockCard />

      <Section
        title={t('settings.browserButton.title', '1-click browser button')}
        className={settingsCenterColumnStyles}
      >
        <p style={{ margin: '0 0 12px', opacity: 0.8, fontSize: '0.9rem' }}>
          {t(
            'settings.browserButton.description',
            'Send any video page from your browser straight into Translator with one click.'
          )}
        </p>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              logButton('settings_add_browser_button');
              void window.appShell.openExternal(BOOKMARKLET_GUIDE_URL);
            }}
          >
            {t('home.addBrowserButton', 'Add 1-click browser button →')}
          </Button>
          <Button
            variant="text"
            size="sm"
            onClick={async () => {
              logButton('settings_copy_bookmarklet');
              try {
                await navigator.clipboard.writeText(BOOKMARKLET_HREF);
                setBookmarkletCopied(true);
                window.setTimeout(() => setBookmarkletCopied(false), 2500);
              } catch {
                void window.appShell.openExternal(BOOKMARKLET_GUIDE_URL);
              }
            }}
          >
            {bookmarkletCopied
              ? t('home.bookmarkletCopied', 'Bookmarklet copied')
              : t('home.copyBookmarklet', 'Copy bookmarklet')}
          </Button>
        </div>
      </Section>

      <PrivacySection />

      {isAdmin && (
        <Section
          title={t('admin.title', 'Admin')}
          className={settingsCenterColumnStyles}
        >
          <AdminResetButton />
        </Section>
      )}

      {isAdmin && <SiteConnectionSection />}

      {/* —————————————————  BYO API KEYS SECTION (if unlocked + API-key mode ON)  ————————————————— */}
      <ByoOpenAiSection />
    </div>
  );
}
