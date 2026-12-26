import { app } from 'electron'
import { updateDelayDaysToMs } from '../../../shared/updater/update-delay'
import { compareVersions } from './updater-fallback'
import { listReleaseBuilds } from './updater-release-builds'
import { releaseSelectionPolicy, meetsReleaseMinimumVersion } from './updater-release-policy'
import { forkAwareAppVersion, isForkMac } from '../../../shared/fork-build'
import { holdForDaemonProtocol } from './updater-daemon-protocol-hold'
import { getReleaseDownloadUrl } from './updater-release-readiness'
import { resolveDefaultReleaseFeed } from './resolve-default-release-feed'
import type { CheckFailureSource } from '../lifecycle/updater-state'
import type { UpdateCheckVariant } from '../lifecycle/updater-types'
import { UpdaterInstallExecution } from '../lifecycle/updater-install-execution'
import { getGenericUpdateFeedOptions } from '../updater-generic-feed-options'

export abstract class UpdaterReleaseFeed extends UpdaterInstallExecution {
  protected async pinDefaultReleaseFeed(
    variant: UpdateCheckVariant = 'default'
  ): Promise<'ready' | 'not-available'> {
    const attemptId = this.checkAttempts.activeId
    // Pin the concrete tag because latest/download can move between check and download; stable checks exclude prereleases.
    const currentVersion = forkAwareAppVersion(app.getVersion())
    const team = this.getTeamUpdatePolicy?.()
    // Ad-hoc Mac builds use a browser download. They have neither a signed ZIP nor a Squirrel feed.
    if (isForkMac()) {
      const { delayDays, minimumVersion } = releaseSelectionPolicy({
        team,
        variant,
        version: currentVersion,
        includePrerelease: false,
        ignoreDelay: this.ignoreUpdateDelayOnce,
        getUpdateDelayDays: this.getUpdateDelayDays
      })
      this.ignoreUpdateDelayOnce = false
      const builds = await listReleaseBuilds('stable')
      if (attemptId === null || !this.checkAttempts.isActive(attemptId)) {
        return 'not-available'
      }
      const cutoff = Date.now() - updateDelayDaysToMs(delayDays)
      const offer = builds.find(
        (build) =>
          compareVersions(build.version, currentVersion) > 0 &&
          (!minimumVersion || meetsReleaseMinimumVersion(build.version, minimumVersion)) &&
          (!delayDays || (build.publishedAt && Date.parse(build.publishedAt) <= cutoff))
      )
      if (!this.getSettledCheckUserInitiated() && !this.areBackgroundUpdateChecksEnabled()) {
        return 'not-available'
      }
      this.teamUpdateApproval = { policy: team, tags: offer ? [offer.tag] : [] }
      this.delayedUpdate = null
      const userInitiated = this.getSettledCheckUserInitiated()
      this.checkAttempts.finish()
      this.clearBackgroundCheckLaunchPending()
      this.backgroundCheckPromotedToUserInitiated = false
      this.userInitiatedCheck = false
      this.completeSilentUpdateCheck(userInitiated)
      if (!offer || !this.allowsCurrentTeamUpdate(offer.version)) {
        this.sendStatus({ state: 'not-available', userInitiated })
        return 'not-available'
      }
      this.availableVersion = offer.version
      this.availableReleaseUrl = offer.installerUrl
      this.sendStatus({
        state: 'available',
        version: offer.version,
        releaseUrl: offer.releaseUrl,
        changelog: null
      })
      return 'not-available'
    }
    let resolved
    try {
      resolved = await resolveDefaultReleaseFeed({
        currentVersion,
        team,
        variant,
        includePrerelease: this.includePrereleaseActive,
        memberChannel: this.getReleaseChannelOverride?.() ?? null,
        ignoreDelay: this.ignoreUpdateDelayOnce,
        getUpdateDelayDays: this.getUpdateDelayDays,
        isStillActive: () => attemptId !== null && this.checkAttempts.isActive(attemptId),
        onPolicyResolved: ({ includePrerelease }) => {
          this.configureTeamReleaseChannel(team, includePrerelease)
          this.ignoreUpdateDelayOnce = false
        },
        onDelayResolved: (delayedUpdate) => {
          this.delayedUpdate = delayedUpdate
        }
      })
    } catch (error) {
      this.prereleaseFallback.clear()
      this.clearPublishingWindowLastGoodCheck()
      throw error
    }
    if (resolved.kind === 'cancelled') {
      return 'not-available'
    }
    if (resolved.kind === 'not-available') {
      this.prereleaseFallback.clear()
      this.clearPublishingWindowLastGoodCheck()
      return resolved.daemonProtocolHeldTag
        ? holdForDaemonProtocol(resolved.daemonProtocolHeldTag, currentVersion)
        : 'not-available'
    }
    this.prereleaseFallback.arm(resolved.prereleaseFallback)
    if (resolved.lastGoodTag) {
      // While the newest tag publishes, a verified last-good feed lets electron-updater emit a real result.
      this.publishingWindowLastGoodCheck = { lastGoodTag: resolved.lastGoodTag }
      console.info(
        `[updater] release feed pinned to last-good: current=${currentVersion} includePrerelease=${resolved.includePrerelease} → ${resolved.url}`
      )
    } else {
      this.clearPublishingWindowLastGoodCheck()
      const label =
        resolved.source === 'stable-fallback'
          ? `stable fallback feed pinned: current=${currentVersion}`
          : `release feed pinned: current=${currentVersion} includePrerelease=${resolved.includePrerelease}`
      console.info(`[updater] ${label} → ${resolved.url}`)
    }
    this.pinTeamApprovedReleaseFeed(resolved.url, team, resolved.tags)
    return 'ready'
  }

  protected retryPrereleaseFallbackAfterMissingManifest(
    message: string,
    userInitiated: boolean | undefined,
    source: CheckFailureSource,
    failureKey: string,
    sourceError?: unknown
  ): boolean {
    const attemptId = this.checkAttempts.activeId
    if (attemptId === null) {
      return false
    }
    // A published tag may lack its manifest briefly; retry once on the previous feed for normal not-available handling.
    const retry = this.prereleaseFallback.beginRetry({
      message,
      userInitiated: Boolean(userInitiated),
      source,
      failureKey,
      error: sourceError
    })
    if (!retry) {
      return false
    }
    const url = getReleaseDownloadUrl(retry.fallbackTag)
    console.info(
      `[updater] prerelease manifest missing for ${retry.primaryTag}; retrying once against ${url}`
    )
    const autoUpdater = this.getAutoUpdater()
    autoUpdater.setFeedURL(getGenericUpdateFeedOptions(url))
    this.userInitiatedCheck = Boolean(userInitiated)
    this.backgroundCheckLaunchPending = !userInitiated
    this.checkAttempts.armStallTimer(attemptId)
    void this.launchUpdateCheck(attemptId)
      .then(() => this.handleSettledUpdateCheckPromise(attemptId))
      .catch((err) => {
        if (!this.checkAttempts.isActive(attemptId)) {
          return
        }
        const fallbackMessage = String(err?.message ?? err)
        if (userInitiated) {
          this.userInitiatedCheck = false
        } else {
          this.backgroundCheckLaunchPending = false
        }
        this.prereleaseFallback.suppressEventFailure(fallbackMessage)
        this.prereleaseFallback.consumeResult()
        void this.sendCheckFailureStatus(fallbackMessage, userInitiated, 'fallback-promise', err)
      })
    return true
  }
}
