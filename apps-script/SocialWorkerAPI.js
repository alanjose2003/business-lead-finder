
/**
 * Secure callback handler for the Netlify social discovery worker.
 * This endpoint is authenticated using SOCIAL_WORKER_SECRET,
 * not a Google dashboard login token.
 */
var SocialWorkerAPI = {

  handle: function (request) {
    request = request || {};

    var expectedSecret = Util.str(
      Settings.get(CONFIG.PROPS.SOCIAL_WORKER_SECRET)
    );

    var suppliedSecret = Util.str(request.secret);

    if (!expectedSecret || !suppliedSecret ||
        suppliedSecret !== expectedSecret) {
      throw apiError_('UNAUTHORIZED', 'Invalid worker credentials.');
    }

    var p = request.params || {};
    var taskId = Util.str(p.task_id);
    var businessId = Util.str(p.business_id);

    if (!taskId || !businessId) {
      throw apiError_(
        'INVALID_INPUT',
        'task_id and business_id are required.'
      );
    }

    var allowedStatuses = [
      'Queued',
      'Processing',
      'Completed',
      'Failed',
      'Cancelled'
    ];

    var status = Util.str(p.task_status);

    if (allowedStatuses.indexOf(status) === -1) {
      throw apiError_('INVALID_INPUT', 'Invalid task status.');
    }

    var taskResult = SocialMedia.updateTask({
      task_id: taskId,
      business_id: businessId,
      task_status: status,
      attempt_count: Number(p.attempt_count || 0),
      started_at: p.started_at || '',
      completed_at: p.completed_at || '',
      error_message: p.error_message || ''
    });

    var profileResult = null;

    if (Array.isArray(p.profiles)) {
      profileResult = SocialMedia.upsertProfiles({
        business_id: businessId,
        business_name: p.business_name || '',
        profiles: p.profiles
      });
    }

    return {
      task: taskResult,
      profiles: profileResult
    };
  }
};
