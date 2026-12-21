import { Routes, Route, Navigate, useLocation } from "react-router-dom";
import { lazy, Suspense } from "react";
import { AuthGuard } from "@/components/layout/AppLayout";

const LoginPage = lazy(() => import("@/pages/LoginPage"));
const DashboardPage = lazy(() => import("@/pages/DashboardPage"));
const InstitutesPage = lazy(() => import("@/pages/InstitutesPage"));
const InstituteDetailPage = lazy(() => import("@/pages/InstituteDetailPage"));
const ModulePresetsPage = lazy(() => import("@/pages/ModulePresetsPage"));
const CreditsPage = lazy(() => import("@/pages/CreditsPage"));
const ActivityPage = lazy(() => import("@/pages/ActivityPage"));
const PulsePage = lazy(() => import("@/pages/PulsePage"));
const PerfPage = lazy(() => import("@/pages/PerfPage"));
const UsagePage = lazy(() => import("@/pages/UsagePage"));
const AiSettingsPage = lazy(() => import("@/pages/AiSettingsPage"));
const ProductsPage = lazy(() => import("@/pages/ProductsPage"));
const CouponsPage = lazy(() => import("@/pages/CouponsPage"));
const ModelDefaultsPage = lazy(() => import("@/pages/ModelDefaultsPage"));
const LlmKeysPage = lazy(() => import("@/pages/LlmKeysPage"));
const InstituteAgentPage = lazy(() => import("@/pages/InstituteAgentPage"));
const MeteringPage = lazy(() => import("@/pages/MeteringPage"));
const StoragePage = lazy(() => import("@/pages/StoragePage"));
const LimitsOverviewPage = lazy(() => import("@/pages/LimitsOverviewPage"));
const PlansPage = lazy(() => import("@/pages/PlansPage"));
const PlanDetailPage = lazy(() => import("@/pages/PlanDetailPage"));
const PlansSimulatePage = lazy(() => import("@/pages/PlansSimulatePage"));
const PlanPnlPage = lazy(() => import("@/pages/PlanPnlPage"));
const PlanStorefrontPage = lazy(() => import("@/pages/PlanStorefrontPage"));
const SubscriptionsPage = lazy(() => import("@/pages/SubscriptionsPage"));
const TutorAssetsPage = lazy(() => import("@/pages/TutorAssetsPage"));
const DemoTopicsPage = lazy(() => import("@/pages/DemoTopicsPage"));
const CallsPage = lazy(() => import("@/pages/CallsPage"));
const ExternalApisPage = lazy(() => import("@/pages/ExternalApisPage"));
const HealthPage = lazy(() => import("@/pages/HealthPage"));
const StatusPage = lazy(() => import("@/pages/StatusPage"));
const StatusAdminPage = lazy(() => import("@/pages/StatusAdminPage"));
const FilesPage = lazy(() => import("@/pages/FilesPage"));
const FileUploadPage = lazy(() => import("@/pages/FileUploadPage"));
const SupportPage = lazy(() => import("@/pages/SupportPage"));
const SupportBoardPage = lazy(() => import("@/pages/SupportBoardPage"));
const SupportSettingsPage = lazy(() => import("@/pages/SupportSettingsPage"));
const VimotionWaitlistPage = lazy(() => import("@/pages/VimotionWaitlistPage"));
const VimotionInviteCodesPage = lazy(() => import("@/pages/VimotionInviteCodesPage"));
const VimotionStatsPage = lazy(() => import("@/pages/VimotionStatsPage"));
const OnboardingFormPage = lazy(() => import("@/pages/OnboardingFormPage"));
const PlanBuilderPage = lazy(() => import("@/pages/PlanBuilderPage"));
const OnboardingAdminPage = lazy(() => import("@/pages/OnboardingAdminPage"));
const WebsiteVisitorsPage = lazy(() => import("@/pages/WebsiteVisitorsPage"));
const BroadcastsPage = lazy(() => import("@/pages/BroadcastsPage"));
const GuidesAdminPage = lazy(() => import("@/pages/GuidesAdminPage"));
const RoadmapAdminPage = lazy(() => import("@/pages/RoadmapAdminPage"));
const TrainingVideosAdminPage = lazy(() => import("@/pages/TrainingVideosAdminPage"));
const WebinarsAdminPage = lazy(() => import("@/pages/WebinarsAdminPage"));
const AppRegistrationPage = lazy(() => import("@/pages/AppRegistrationPage"));
const AppDetailPage = lazy(() => import("@/pages/AppDetailPage"));
const PmViewPage = lazy(() => import("@/pages/PmViewPage"));
const NotFoundPage = lazy(() => import("@/pages/NotFoundPage"));

/** Old Command Center links (with ?tab=) land on the PM View. */
function KeepQueryRedirect({ to }: { to: string }) {
  const { search } = useLocation();
  return <Navigate to={`${to}${search}`} replace />;
}

function PageLoader() {
  return (
    <div className="flex h-full items-center justify-center">
      <div className="h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent" />
    </div>
  );
}

function App() {
  return (
    <Suspense fallback={<PageLoader />}>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/status" element={<StatusPage />} />
        <Route path="/onboarding/:slug" element={<OnboardingFormPage />} />
        {/* Plan builder: reached from the onboarding form, or opened cold as a public link. */}
        <Route path="/pricing" element={<PlanBuilderPage />} />
        <Route path="/pricing/:slug" element={<PlanBuilderPage />} />
        <Route element={<AuthGuard />}>
          <Route index element={<DashboardPage />} />
          <Route path="institutes" element={<InstitutesPage />} />
          <Route path="institutes/:id" element={<InstituteDetailPage />} />
          <Route path="institute-agent" element={<InstituteAgentPage />} />
          <Route path="module-presets" element={<ModulePresetsPage />} />
          <Route path="credits" element={<CreditsPage />} />
          <Route path="pulse" element={<PulsePage />} />
          <Route path="performance" element={<PerfPage />} />
          <Route path="activity" element={<ActivityPage />} />
          <Route path="usage" element={<UsagePage />} />
          <Route path="ai-settings" element={<AiSettingsPage />} />
          <Route path="products" element={<ProductsPage />} />
          <Route path="coupons" element={<CouponsPage />} />
          <Route path="model-defaults" element={<ModelDefaultsPage />} />
          <Route path="llm-keys" element={<LlmKeysPage />} />
          <Route path="metering" element={<MeteringPage />} />
          <Route path="storage" element={<StoragePage />} />
          <Route path="ai-limits" element={<LimitsOverviewPage />} />
          <Route path="ai-plans" element={<PlansPage />} />
          <Route path="ai-plans/simulate" element={<PlansSimulatePage />} />
          <Route path="ai-plans/pnl" element={<PlanPnlPage />} />
          <Route path="ai-plans/storefront" element={<PlanStorefrontPage />} />
          <Route path="ai-plans/:id" element={<PlanDetailPage />} />
          <Route path="ai-subscriptions" element={<SubscriptionsPage />} />
          <Route path="tutor-assets" element={<TutorAssetsPage />} />
          <Route path="demo-topics" element={<DemoTopicsPage />} />
          <Route path="calls" element={<CallsPage />} />
          <Route path="external-apis" element={<ExternalApisPage />} />
          <Route path="health" element={<HealthPage />} />
          <Route path="admin/status" element={<StatusAdminPage />} />
          <Route path="files" element={<FilesPage />} />
          <Route path="files/upload" element={<FileUploadPage />} />
          <Route path="support" element={<SupportPage />} />
          <Route path="support/board" element={<SupportBoardPage />} />
          <Route path="support/settings" element={<SupportSettingsPage />} />
          <Route path="broadcasts" element={<BroadcastsPage />} />
          <Route path="guides" element={<GuidesAdminPage />} />
          <Route path="roadmap" element={<RoadmapAdminPage />} />
          <Route path="training-videos" element={<TrainingVideosAdminPage />} />
          <Route path="webinars" element={<WebinarsAdminPage />} />
          <Route path="apps" element={<AppRegistrationPage />} />
          <Route path="apps/:id" element={<AppDetailPage />} />
          <Route path="vimotion/waitlist" element={<VimotionWaitlistPage />} />
          <Route path="vimotion/invite-codes" element={<VimotionInviteCodesPage />} />
          <Route path="vimotion/stats" element={<VimotionStatsPage />} />
          <Route path="onboarding" element={<OnboardingAdminPage />} />
          <Route path="website-visitors" element={<WebsiteVisitorsPage />} />
          <Route path="pm-view" element={<PmViewPage />} />
          <Route path="command-center" element={<KeepQueryRedirect to="/pm-view" />} />
          <Route path="command-center/accounts" element={<Navigate to="/pm-view?tab=overview" replace />} />
          <Route path="command-center/revenue" element={<Navigate to="/pm-view?tab=revenue" replace />} />
          <Route path="*" element={<NotFoundPage />} />
        </Route>
      </Routes>
    </Suspense>
  );
}

export default App;
