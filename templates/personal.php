<?php

declare(strict_types=1);
?>
<div id="kommando-settings" class="section kommando-settings">
	<h2>Kommando</h2>
	<p class="kommando-settings__intro">
		<?php p($l->t('Press Ctrl+K (⌘K on a Mac) anywhere in Nextcloud to search and act.')); ?>
	</p>
	<p class="kommando-settings__intro">
		<?php p($l->t('Type “about” and a name for Orbit. Paste a mail or the minutes of a meeting to unpack them into events and tasks. Type “tidy” and a folder name to tidy it up, with a preview and one-click undo. Type “fit” to see whether your open tasks fit into your week. Type “doors” to see who can get at everything you share.')); ?>
	</p>

	<form id="kommando-personal-form" class="kommando-settings__form">
		<label class="kommando-settings__row">
			<span><?php p($l->t('Main shortcut')); ?></span>
			<input type="text" name="shortcut" id="kommando-shortcut" placeholder="ctrl+k" autocomplete="off">
			<small><?php p($l->t('Format: ctrl+k, ctrl+shift+k, alt+space, meta+j')); ?></small>
		</label>
		<label class="kommando-settings__row">
			<span><?php p($l->t('Alternative shortcut')); ?></span>
			<input type="text" name="shortcutAlt" id="kommando-shortcut-alt" placeholder="ctrl+shift+k" autocomplete="off">
			<small><?php p($l->t('Used when another app already uses the main shortcut, for example the text editor.')); ?></small>
		</label>
		<label class="kommando-settings__row kommando-settings__row--check">
			<input type="checkbox" name="ai" id="kommando-ai-personal">
			<span><?php p($l->t('Offer AI suggestions when I type "!" (nothing runs without my confirmation)')); ?></span>
		</label>
		<label class="kommando-settings__row kommando-settings__row--check">
			<input type="checkbox" name="syncFrecency" id="kommando-sync">
			<span><?php p($l->t('Remember my most used commands on this device only')); ?></span>
		</label>
		<p><button type="submit" class="button button--primary"><?php p($l->t('Save')); ?></button>
			<span id="kommando-personal-status" class="kommando-settings__status" role="status"></span></p>
	</form>
</div>
