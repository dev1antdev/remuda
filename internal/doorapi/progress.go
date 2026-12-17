package doorapi

// The one write behind the door: the calling agent's own progress line on its workspace's card.

// Progress keeps the pane's agent's progress line, sent to the cockpit as PUT /api/progress; an empty text clears it.
func (c *Client) Progress(pane, text string) error {
	return c.do("PUT", "/api/progress", map[string]string{"pane": pane, "text": text}, nil)
}
