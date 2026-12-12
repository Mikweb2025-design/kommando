<?php

declare(strict_types=1);
?>
<div id="kommando-settings" class="section kommando-settings">
	<h2>Kommando</h2>
	<p class="kommando-settings__intro">
		<?php p($l->t('Kommando is a command palette for the whole Nextcloud instance. It uses only the official APIs and the permissions of the signed-in user.')); ?>
	</p>

	<form id="kommando-admin-form" class="kommando-settings__form">
		<label class="kommando-settings__row kommando-settings__row--check">
			<input type="checkbox" name="ai_enabled" id="kommando-ai-enabled">
			<span><?php p($l->t('Allow the optional AI step (the model only proposes a command, the user confirms it)')); ?></span>
		</label>
		<label class="kommando-settings__row kommando-settings__row--check">
			<input type="checkbox" name="admin_commands" id="kommando-admin-commands">
			<span><?php p($l->t('Allow admin commands (create users, groups, enable apps, read the logs)')); ?></span>
		</label>
		<label class="kommando-settings__row">
			<span><?php p($l->t('Disable Kommando for these groups')); ?></span>
			<input type="text" name="disabled_groups" id="kommando-disabled-groups" placeholder="guests, externals" autocomplete="off">
			<small><?php p($l->t('Comma-separated group IDs. They keep the shortcut but AI and admin commands are disabled.')); ?></small>
		</label>
		<p><button type="submit" class="button button--primary"><?php p($l->t('Save')); ?></button>
			<span id="kommando-admin-status" class="kommando-settings__status" role="status"></span></p>
	</form>
</div>
