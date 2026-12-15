package main

import (
	"bufio"
	"context"
	"errors"
	"fmt"
	"io"
	"net"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"time"

	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/types"
)

var (
	payslipPhone    = regexp.MustCompile(`^[1-9][0-9]{7,14}$`)
	payslipJID      = regexp.MustCompile(`^[1-9][0-9]{7,19}@(s\.whatsapp\.net|lid)$`)
	brazilianMobile = regexp.MustCompile(`^55[1-9][1-9](9)?[6-9][0-9]{7}$`)
)

func payslipDestination(ctx context.Context, phone string, lookup func(context.Context, []string) ([]types.IsOnWhatsAppResponse, error)) (types.JID, error) {
	numbers := []string{"+" + phone}
	if brazilianMobile.MatchString(phone) {
		if len(phone) == 13 {
			numbers = append(numbers, "+"+phone[:4]+phone[5:])
		} else {
			numbers = append(numbers, "+"+phone[:4]+"9"+phone[4:])
		}
	}
	results, err := lookup(ctx, numbers)
	if err != nil {
		return types.EmptyJID, err
	}
	for _, number := range numbers {
		var destination types.JID
		for _, candidate := range results {
			jid := candidate.JID.ToNonAD()
			if !candidate.IsIn || strings.TrimPrefix(candidate.Query, "+") != number[1:] ||
				!payslipJID.MatchString(jid.String()) {
				continue
			}
			if (!candidate.PhoneNumber.IsEmpty() && !slices.Contains(numbers, "+"+candidate.PhoneNumber.User)) ||
				(jid.Server == types.DefaultUserServer && !slices.Contains(numbers, "+"+jid.User)) {
				continue
			}
			if !destination.IsEmpty() && destination != jid {
				return types.EmptyJID, nil
			}
			destination = jid
		}
		if !destination.IsEmpty() {
			return destination, nil
		}
	}
	return types.EmptyJID, nil
}

func startPayslipLookup(ctx context.Context, database string, client *whatsmeow.Client) error {
	socketPath := filepath.Join(filepath.Dir(database), "payslip-lookup.sock")
	if info, err := os.Lstat(socketPath); err == nil {
		if info.Mode()&os.ModeSocket == 0 {
			return errors.New("caminho da consulta WhatsApp não é um socket")
		}
		if err = os.Remove(socketPath); err != nil {
			return err
		}
	} else if !errors.Is(err, os.ErrNotExist) {
		return err
	}
	listener, err := net.Listen("unix", socketPath)
	if err != nil {
		return err
	}
	if err = os.Chmod(socketPath, 0o600); err != nil {
		listener.Close()
		return err
	}
	go func() {
		<-ctx.Done()
		listener.Close()
	}()
	go func() {
		for {
			connection, err := listener.Accept()
			if err != nil {
				return
			}
			go handlePayslipLookup(ctx, connection, client.IsOnWhatsApp)
		}
	}()
	return nil
}

func handlePayslipLookup(ctx context.Context, connection net.Conn, lookup func(context.Context, []string) ([]types.IsOnWhatsAppResponse, error)) {
	defer connection.Close()
	deadline := time.Now().Add(8 * time.Second)
	connection.SetDeadline(deadline)
	phone, err := bufio.NewReader(io.LimitReader(connection, 17)).ReadString('\n')
	if err != nil || !payslipPhone.MatchString(strings.TrimSuffix(phone, "\n")) {
		return
	}
	ctx, cancel := context.WithDeadline(ctx, deadline)
	defer cancel()
	destination, err := payslipDestination(ctx, strings.TrimSuffix(phone, "\n"), lookup)
	switch {
	case err != nil:
		fmt.Fprintln(connection, "unavailable")
	case destination.IsEmpty():
		fmt.Fprintln(connection, "not_registered")
	default:
		fmt.Fprintln(connection, destination.String())
	}
}
